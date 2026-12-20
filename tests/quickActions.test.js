import {evaluateMath, parseQuickAction} from '../quickActions.js';

function equal(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected}, received ${actual}`);
}

equal(evaluateMath('2+3*4'), '14', 'operator precedence');
equal(evaluateMath('(2+3)^2'), '25', 'parentheses and powers');
equal(evaluateMath('sqrt(81)'), '9', 'functions');
equal(evaluateMath('alert(1)'), null, 'reject arbitrary functions');
equal(parseQuickAction('10 km to mi').value, '6.21371192237 mi', 'unit conversion');
equal(parseQuickAction('!gnome panel').type, 'web', 'web prefix');
equal(parseQuickAction('WWW: café & té').value,
    'https://www.google.com/search?q=caf%C3%A9%20%26%20t%C3%A9', 'encoded Google query');
equal(parseQuickAction('www:  '), null, 'empty Google query');
equal(parseQuickAction('>echo hello').type, 'command', 'command prefix');
equal(parseQuickAction('normal search'), null, 'normal search passthrough');

print('quickActions: ok');
