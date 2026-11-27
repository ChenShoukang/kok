import Decimal from 'decimal.js';

const Arithmetic = Decimal.clone({ precision: 29, rounding: Decimal.ROUND_HALF_EVEN });

export function calculate(expression: unknown): string {
  if (typeof expression !== 'string' || expression.length > 256 || !expression.trim()) {
    throw new Error('Use a bounded arithmetic expression with numbers, +, -, *, / and parentheses.');
  }
  const invalid = () => new Error('Invalid arithmetic expression or division by zero.');
  let remaining = expression.trimStart();

  function consume(length: number) {
    remaining = remaining.slice(length).trimStart();
  }

  function factor(depth: number): Decimal {
    if (depth > 16) throw invalid();
    const next = remaining[0];
    if (next === '+' || next === '-') {
      consume(1);
      const operand = factor(depth + 1);
      return next === '-' ? operand.negated() : operand;
    }
    if (next === '(') {
      consume(1);
      const operand = sum(depth + 1);
      if (remaining[0] !== ')') throw invalid();
      consume(1);
      return operand;
    }
    const number = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)/.exec(remaining)?.[0];
    if (!number) throw invalid();
    consume(number.length);
    return new Arithmetic(number);
  }

  function product(depth: number): Decimal {
    let result = factor(depth);
    while (remaining[0] === '*' || remaining[0] === '/') {
      const operator = remaining[0];
      consume(1);
      const operand = factor(depth);
      if (operator === '/' && operand.isZero()) throw invalid();
      result = operator === '*' ? result.times(operand) : result.div(operand);
    }
    return result;
  }

  function sum(depth: number): Decimal {
    let result = product(depth);
    while (remaining[0] === '+' || remaining[0] === '-') {
      const operator = remaining[0];
      consume(1);
      const operand = product(depth);
      result = operator === '+' ? result.plus(operand) : result.minus(operand);
    }
    return result;
  }

  const result = sum(1);
  if (remaining || !result.isFinite() || result.abs().gt('1e20')) throw invalid();
  return result.toDecimalPlaces(28).toFixed();
}
