// Pure helpers for the search field: math, unit conversion, commands, web.
// No eval(): expressions go through a small recursive-descent parser.

const FUNCTIONS = {
    sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos,
    tan: Math.tan, log: Math.log10, ln: Math.log, round: Math.round,
    floor: Math.floor, ceil: Math.ceil,
};
const CONSTANTS = {pi: Math.PI, e: Math.E};

const UNITS = {
    length: {m: 1, km: 1000, cm: 0.01, mm: 0.001, mi: 1609.344, ft: 0.3048, in: 0.0254, yd: 0.9144},
    mass: {kg: 1, g: 0.001, lb: 0.45359237, oz: 0.028349523125},
    data: {b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1048576, gib: 1073741824},
    time: {s: 1, min: 60, h: 3600, d: 86400},
};

class Parser {
    constructor(text) {
        this._tokens = text.toLowerCase().match(/\d+\.?\d*|\.\d+|[a-z]+|[-+*/^%(),]/g) ?? [];
        this._pos = 0;
        if (this._tokens.join('').length !== text.replace(/\s+/g, '').length)
            throw new Error('invalid');
    }

    parse() {
        const value = this._expression();
        if (this._pos !== this._tokens.length)
            throw new Error('invalid');
        return value;
    }

    _peek() {
        return this._tokens[this._pos];
    }

    _next() {
        return this._tokens[this._pos++];
    }

    _expression() {
        let value = this._term();
        while (this._peek() === '+' || this._peek() === '-')
            value = this._next() === '+' ? value + this._term() : value - this._term();
        return value;
    }

    _term() {
        let value = this._power();
        while (['*', '/', '%'].includes(this._peek())) {
            const op = this._next();
            const right = this._power();
            if (op === '*')
                value *= right;
            else if (op === '/')
                value /= right;
            else
                value %= right;
        }
        return value;
    }

    _power() {
        const base = this._unary();
        if (this._peek() === '^') {
            this._next();
            return base ** this._power();
        }
        return base;
    }

    _unary() {
        if (this._peek() === '-') {
            this._next();
            return -this._unary();
        }
        if (this._peek() === '+') {
            this._next();
            return this._unary();
        }
        return this._primary();
    }

    _primary() {
        const token = this._next();
        if (token === undefined)
            throw new Error('invalid');
        if (/^[\d.]/.test(token))
            return parseFloat(token);
        if (token === '(') {
            const value = this._expression();
            if (this._next() !== ')')
                throw new Error('invalid');
            return value;
        }
        if (token in CONSTANTS)
            return CONSTANTS[token];
        if (token in FUNCTIONS) {
            if (this._next() !== '(')
                throw new Error('invalid');
            const value = this._expression();
            if (this._next() !== ')')
                throw new Error('invalid');
            return FUNCTIONS[token](value);
        }
        throw new Error('invalid');
    }
}

function formatNumber(value) {
    if (!Number.isFinite(value))
        return null;
    return String(parseFloat(value.toPrecision(12)));
}

export function evaluateMath(text) {
    try {
        return formatNumber(new Parser(text).parse());
    } catch {
        return null;
    }
}

function convertUnits(text) {
    const match = text.trim().toLowerCase().match(
        /^(-?\d+(?:[.,]\d+)?)\s*([a-z]+)\s+(?:to|in|a|en)\s+([a-z]+)$/);
    if (!match)
        return null;
    const value = parseFloat(match[1].replace(',', '.'));
    const [, , from, to] = match;
    for (const table of Object.values(UNITS)) {
        if (from in table && to in table)
            return `${formatNumber(value * table[from] / table[to])} ${to}`;
    }
    return null;
}

/**
 * Returns {type, text, value} or null.
 * type: 'math' | 'units' | 'command' | 'web' | 'google'
 */
export function parseQuickAction(query) {
    const text = query.trim();
    if (!text)
        return null;

    if (/^www:/i.test(text)) {
        const terms = text.slice(4).trim();
        return terms ? {type: 'google', text: terms,
            value: `https://www.google.com/search?q=${encodeURIComponent(terms)}`} : null;
    }
    if (text.startsWith('>')) {
        const command = text.slice(1).trim();
        return command ? {type: 'command', text: command, value: command} : null;
    }
    if (text.startsWith('!')) {
        const terms = text.slice(1).trim();
        return terms ? {type: 'web', text: terms, value: terms} : null;
    }

    const converted = convertUnits(text);
    if (converted)
        return {type: 'units', text: converted, value: converted};

    const expression = text.startsWith('=') ? text.slice(1) : text;
    // Plain numbers are not worth an answer row unless the user typed "=".
    if (!text.startsWith('=') && !/[-+*/^%()]|sqrt|sin|cos|tan|log|ln/i.test(expression))
        return null;
    const result = evaluateMath(expression);
    return result === null ? null : {type: 'math', text: `${expression.trim()} = ${result}`, value: result};
}
