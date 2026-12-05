import type { Distribution, GraphNode, SimulationModel } from './types.js';

export class ModelParseError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(errors.join('\n'));
    this.name = 'ModelParseError';
    this.errors = errors;
  }
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_-]*$/;

function tokenize(line: string): string[] {
  const tokens: string[] = [];
  let token = '';
  let quote = false;
  let depth = 0;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"' && line[index - 1] !== '\\') {
      quote = !quote;
      token += char;
    } else if (!quote && char === '(') {
      depth += 1;
      token += char;
    } else if (!quote && char === ')') {
      depth -= 1;
      token += char;
    } else if (!quote && depth === 0 && /\s/.test(char)) {
      if (token) tokens.push(token);
      token = '';
    } else {
      token += char;
    }
  }

  if (quote) throw new ModelParseError(['Незакрытая кавычка в названии.']);
  if (depth !== 0) throw new ModelParseError(['Незакрытая скобка в параметре.']);
  if (token) tokens.push(token);
  return tokens;
}

function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  return value.slice(1, -1).replace(/\\"/g, '"');
}

function parseNumber(value: string, key: string, errors: string[]): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    errors.push(`Параметр ${key} должен быть числом.`);
    return 0;
  }
  return parsed;
}

function parseDistribution(value: string, errors: string[]): Distribution {
  const match = /^(constant|uniform|exponential)\((.*)\)$/.exec(value);
  if (!match) {
    errors.push(`Некорректное распределение: ${value}.`);
    return { type: 'constant', value: 1 };
  }

  const params = new Map<string, string>();
  for (const part of match[2].split(',')) {
    const [key, raw] = part.split('=');
    if (key && raw) params.set(key.trim(), raw.trim());
  }

  if (match[1] === 'constant') {
    const result = Number(params.get('value'));
    if (!Number.isFinite(result)) errors.push('constant требует value=число.');
    return { type: 'constant', value: Number.isFinite(result) ? result : 1 };
  }

  if (match[1] === 'uniform') {
    const min = Number(params.get('min'));
    const max = Number(params.get('max'));
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min) {
      errors.push('uniform требует 0 <= min <= max.');
    }
    return { type: 'uniform', min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : Math.max(0, min) };
  }

  const mean = Number(params.get('mean'));
  if (!Number.isFinite(mean) || mean <= 0) errors.push('exponential требует mean > 0.');
  return { type: 'exponential', mean: Number.isFinite(mean) && mean > 0 ? mean : 1 };
}

function parseAssignments(tokens: string[], errors: string[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const token of tokens) {
    const separator = token.indexOf('=');
    if (separator < 1 || separator === token.length - 1) {
      errors.push(`Ожидается параметр вида key=value: ${token}.`);
      continue;
    }
    const key = token.slice(0, separator);
    const value = token.slice(separator + 1);
    result[key] = value;
  }
  return result;
}

function normalizeConfig(
  raw: Record<string, unknown>,
  kind: GraphNode['kind'],
  errors: string[]
): Record<string, unknown> {
  const config: Record<string, unknown> = { ...raw };
  const numeric = (key: string, fallback: number) => {
    if (config[key] === undefined) return fallback;
    const value = parseNumber(String(config[key]), key, errors);
    config[key] = value;
    return value;
  };

  if (kind === 'source') {
    const value = config.interval ?? 'exponential(mean=4)';
    config.interval = typeof value === 'object' ? value : parseDistribution(String(value), errors);
  } else if (kind === 'queue') {
    numeric('capacity', 20);
  } else if (kind === 'service') {
    numeric('servers', 1);
    const value = config.duration ?? 'constant(value=3)';
    config.duration = typeof value === 'object' ? value : parseDistribution(String(value), errors);
  } else if (kind === 'gate') {
    numeric('probability', 0.5);
  }

  return config;
}

function isDistribution(value: unknown): value is Distribution {
  if (!value || typeof value !== 'object') return false;
  const distribution = value as Distribution;
  if (distribution.type === 'constant') return Number.isFinite(distribution.value) && distribution.value >= 0;
  if (distribution.type === 'uniform') {
    return Number.isFinite(distribution.min) && Number.isFinite(distribution.max) && distribution.min >= 0 && distribution.max >= distribution.min;
  }
  if (distribution.type === 'exponential') return Number.isFinite(distribution.mean) && distribution.mean > 0;
  return false;
}

export function validateModel(model: SimulationModel): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();

  if (!model.name.trim()) errors.push('Название модели не может быть пустым.');
  if (!Number.isFinite(model.horizon) || model.horizon <= 0 || model.horizon > 86_400) {
    errors.push('Горизонт моделирования должен быть от 0 до 86400.');
  }
  if (!Number.isInteger(model.seed)) errors.push('Seed должен быть целым числом.');

  for (const node of model.nodes) {
    if (!IDENTIFIER.test(node.id)) errors.push(`Некорректный идентификатор блока: ${node.id}.`);
    if (ids.has(node.id)) errors.push(`Повторяющийся идентификатор блока: ${node.id}.`);
    ids.add(node.id);
    if (!node.name.trim()) errors.push(`У блока ${node.id} пустое название.`);
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) errors.push(`Некорректная позиция блока ${node.id}.`);

    if (node.kind === 'source' && !isDistribution(node.config.interval)) errors.push(`Источник ${node.id} требует interval.`);
    if (node.kind === 'queue' && (!Number.isInteger(node.config.capacity) || Number(node.config.capacity) < 1)) {
      errors.push(`Очередь ${node.id} требует capacity >= 1.`);
    }
    if (node.kind === 'service') {
      if (!Number.isInteger(node.config.servers) || Number(node.config.servers) < 1) errors.push(`Процесс ${node.id} требует servers >= 1.`);
      if (!isDistribution(node.config.duration)) errors.push(`Процесс ${node.id} требует duration.`);
    }
    if (node.kind === 'gate' && (Number(node.config.probability) < 0 || Number(node.config.probability) > 1)) {
      errors.push(`Вероятность блока ${node.id} должна быть от 0 до 1.`);
    }
  }

  if (model.nodes.filter((node) => node.kind === 'source').length !== 1) errors.push('MVP-модель должна содержать ровно один источник.');
  if (!model.nodes.some((node) => node.kind === 'sink')) errors.push('Модель должна содержать хотя бы один блок завершения.');

  const pairs = new Set<string>();
  const outgoing = new Map<string, number>();
  const incoming = new Map<string, number>();
  for (const edge of model.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) errors.push(`Связь ${edge.from} -> ${edge.to} ссылается на неизвестный блок.`);
    if (edge.from === edge.to) errors.push(`Блок ${edge.from} не может ссылаться на себя.`);
    const pair = `${edge.from}->${edge.to}`;
    if (pairs.has(pair)) errors.push(`Повторяющаяся связь: ${pair}.`);
    pairs.add(pair);
    outgoing.set(edge.from, (outgoing.get(edge.from) ?? 0) + 1);
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  }

  for (const node of model.nodes) {
    const inputCount = incoming.get(node.id) ?? 0;
    const outputCount = outgoing.get(node.id) ?? 0;
    if (node.kind === 'source' && inputCount !== 0) errors.push(`Источник ${node.id} не может иметь вход.`);
    if (node.kind === 'sink' && outputCount !== 0) errors.push(`Завершение ${node.id} не может иметь выход.`);
    if (node.kind !== 'source' && inputCount === 0) errors.push(`Блок ${node.id} не имеет входящей связи.`);
    if (node.kind !== 'sink' && outputCount === 0) errors.push(`Блок ${node.id} не имеет исходящей связи.`);
    if (node.kind === 'gate' && outputCount > 2) errors.push(`Ветвление ${node.id} поддерживает не более двух выходов.`);
    if (node.kind !== 'gate' && outputCount > 1) errors.push(`Блок ${node.id} поддерживает один выход.`);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) {
      errors.push(`Обнаружен цикл: ${id}. Циклические модели появятся в следующей версии.`);
      return;
    }
    if (visited.has(id)) return;
    visiting.add(id);
    for (const edge of model.edges.filter((item) => item.from === id)) visit(edge.to);
    visiting.delete(id);
    visited.add(id);
  };
  for (const node of model.nodes) visit(node.id);

  return [...new Set(errors)];
}

export function parseModel(code: string): SimulationModel {
  const errors: string[] = [];
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  const model: SimulationModel = { version: 1, name: 'Новая модель', horizon: 120, seed: 42, nodes: [], edges: [] };
  let started = false;
  let ended = false;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index].replace(/\/\/.*$/, '').trim();
    if (!raw) continue;
    const lineNumber = index + 1;

    if (raw === '@startmodel') {
      if (started) errors.push(`Строка ${lineNumber}: повторный @startmodel.`);
      started = true;
      continue;
    }
    if (raw === '@endmodel') {
      ended = true;
      continue;
    }
    if (!started) {
      errors.push(`Строка ${lineNumber}: модель должна начинаться с @startmodel.`);
      continue;
    }

    try {
      const edgeMatch = /^([A-Za-z_][A-Za-z0-9_-]*)\s*->\s*([A-Za-z_][A-Za-z0-9_-]*)$/.exec(raw);
      if (edgeMatch) {
        model.edges.push({ id: `${edgeMatch[1]}__${edgeMatch[2]}`, from: edgeMatch[1], to: edgeMatch[2] });
        continue;
      }

      const tokens = tokenize(raw);
      const head = tokens[0];
      if (head === 'model') {
        const assignments = parseAssignments(tokens.slice(2), errors);
        model.name = tokens[1] ? unquote(tokens[1]) : model.name;
        if (assignments.horizon !== undefined) model.horizon = parseNumber(String(assignments.horizon), 'horizon', errors);
        if (assignments.seed !== undefined) model.seed = parseNumber(String(assignments.seed), 'seed', errors);
        continue;
      }

      if (!['source', 'queue', 'service', 'gate', 'sink'].includes(head)) {
        errors.push(`Строка ${lineNumber}: неизвестная команда ${head}.`);
        continue;
      }

      const kind = head as GraphNode['kind'];
      const nodeId = tokens[1];
      const name = tokens[2] ? unquote(tokens[2]) : nodeId;
      const parameterTokens = tokens.slice(3);

      let x = 80 + model.nodes.length * 230;
      let y = 180 + (model.nodes.length % 2) * 130;
      const atIndex = parameterTokens.findIndex((token) => /^at\(/.test(token));
      if (atIndex >= 0) {
        const match = /^at\((-?[\d.]+),(-?[\d.]+)\)$/.exec(parameterTokens[atIndex]);
        if (match) {
          x = Number(match[1]);
          y = Number(match[2]);
        } else {
          errors.push(`Строка ${lineNumber}: некорректная позиция at(x,y).`);
        }
        parameterTokens.splice(atIndex, 1);
      }

      const rawConfig = parseAssignments(parameterTokens, errors);
      model.nodes.push({
        id: nodeId,
        kind,
        name,
        x,
        y,
        config: normalizeConfig(rawConfig, kind, errors)
      });
    } catch (error) {
      errors.push(`Строка ${lineNumber}: ${error instanceof Error ? error.message : 'ошибка разбора'}`);
    }
  }

  if (!started) errors.push('Отсутствует @startmodel.');
  if (!ended) errors.push('Отсутствует @endmodel.');
  errors.push(...validateModel(model));
  if (errors.length) throw new ModelParseError([...new Set(errors)]);
  return model;
}

function distributionCode(value: unknown): string {
  const distribution = value as Distribution;
  if (distribution.type === 'constant') return `constant(value=${distribution.value})`;
  if (distribution.type === 'uniform') return `uniform(min=${distribution.min},max=${distribution.max})`;
  return `exponential(mean=${distribution.mean})`;
}

function quote(value: string): string {
  return `"${value.replace(/"/g, '\\"')}"`;
}

export function modelToCode(model: SimulationModel): string {
  const lines = ['@startmodel', `model ${quote(model.name)} horizon=${model.horizon} seed=${model.seed}`, ''];
  for (const node of model.nodes) {
    const params: string[] = [node.id, quote(node.name), `at(${node.x},${node.y})`];
    for (const [key, value] of Object.entries(node.config)) {
      if (typeof value === 'object' && value && 'type' in value) params.push(`${key}=${distributionCode(value)}`);
      else params.push(`${key}=${String(value)}`);
    }
    lines.push(`${node.kind} ${params.join(' ')}`);
  }
  lines.push('');
  for (const edge of model.edges) lines.push(`${edge.from} -> ${edge.to}`);
  lines.push('@endmodel');
  return lines.join('\n');
}

export function createDefaultModel(): SimulationModel {
  return {
    version: 1,
    name: 'Новая модель',
    horizon: 120,
    seed: 42,
    nodes: [
      { id: 'arrivals', kind: 'source', name: 'Источник', x: 40, y: 190, config: { interval: { type: 'exponential', mean: 4 } } },
      { id: 'queue', kind: 'queue', name: 'Очередь', x: 300, y: 190, config: { capacity: 20 } },
      { id: 'checkout', kind: 'service', name: 'Процесс', x: 560, y: 190, config: { servers: 2, duration: { type: 'uniform', min: 2, max: 5 } } },
      { id: 'done', kind: 'sink', name: 'Завершение', x: 820, y: 190, config: {} }
    ],
    edges: [
      { id: 'arrivals__queue', from: 'arrivals', to: 'queue' },
      { id: 'queue__checkout', from: 'queue', to: 'checkout' },
      { id: 'checkout__done', from: 'checkout', to: 'done' }
    ]
  };
}
