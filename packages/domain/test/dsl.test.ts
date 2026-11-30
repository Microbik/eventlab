import { describe, expect, it } from 'vitest';
import { createDefaultModel, modelToCode, parseModel, validateModel, ModelParseError } from '../src/index.js';

describe('model DSL', () => {
  it('round-trips positions, parameters and connections', () => {
    const model = createDefaultModel();
    const code = modelToCode(model);
    expect(parseModel(code)).toEqual(model);
  });

  it('rejects the removed custom block command', () => {
    const code = `@startmodel
model "Custom" horizon=20 seed=7
source input "Input" at(10,20) interval=constant(value=2)
custom priority service "Priority desk" at(300,20) servers=3
sink output "Done" at(500,20)
input -> output
@endmodel`;
    expect(() => parseModel(code)).toThrow(/неизвестная команда custom/);
  });

  it('rejects cycles and invalid queue capacity', () => {
    const code = `@startmodel
model "Broken"
source input
queue buffer capacity=0
service work
input -> buffer
buffer -> work
work -> buffer
@endmodel`;
    expect(() => parseModel(code)).toThrow(ModelParseError);
    expect(validateModel(createDefaultModel())).toEqual([]);
  });
});
