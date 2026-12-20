// Made-up conversations. Nothing here comes from a real session.
const color = (code) => (text) => `\x1b[38;2;${code}m${text}\x1b[0m`;
const dim = color('130;140;135');
const green = color('143;194;124');
const blue = color('121;169;224');
const bold = (text) => `\x1b[1m${text}\x1b[0m`;
const added = (text) => `\x1b[48;2;25;48;32m${text.padEnd(58)}\x1b[0m`;
const removed = (text) => `\x1b[48;2;58;28;28m${text.padEnd(58)}\x1b[0m`;
const screen = (...lines) => `\r\n${lines.join('\r\n')}`;

export const demoIds = {
  cart: '10000000-0000-4000-8000-000000000001',
  export: '10000000-0000-4000-8000-000000000002',
};

export const scenes = {
  [demoIds.cart]: {
    status: 'running',
    context: 46,
    text: screen(
      `${dim('>')} The cart total is wrong when a coupon covers the whole order.`,
      '',
      `${green('●')} The discount is applied after shipping is added, so a full`,
      '  coupon leaves the shipping cost negative. I will cap it at the',
      '  subtotal and add a test for that case.',
      '',
      `${green('●')} ${bold('Update')}(src/cart/total.ts)`,
      `  ${dim('└ Added 2 lines, removed 1 line')}`,
      `     ${dim('41')}    const subtotal = sum(items);`,
      `     ${dim('42')} ${removed('-  const discount = coupon.amount;')}`,
      `     ${dim('42')} ${added('+  // A coupon never pays for shipping.')}`,
      `     ${dim('43')} ${added('+  const discount = Math.min(coupon.amount, subtotal);')}`,
      `     ${dim('44')}    return subtotal - discount + shipping;`,
      '',
      `${green('●')} ${bold('Bash')}(npm test -- cart)`,
      `  ${dim('└')} ${green('✓')} 23 tests passed`,
      '',
      `${blue('✻')} Checking the checkout page…`,
      '',
      '',
      dim('─'.repeat(66)),
      '> ',
    ),
  },
  [demoIds.export]: {
    status: 'waiting',
    context: 81,
    text: screen(
      `${dim('>')} Add a CSV export to the monthly report.`,
      '',
      `${green('●')} The report already builds rows in one place, so the`,
      '  export can reuse them. I need one package to write the file.',
      '',
      dim('─'.repeat(54)),
      ` ${bold('Bash command')}`,
      '',
      '   npm install csv-stringify',
      `   ${dim('Install the CSV writer')}`,
      '',
      ' Do you want to proceed?',
      ` ${blue('❯ 1. Yes')}`,
      '   2. Yes, and don’t ask again for npm install',
      `   3. No, and tell Claude what to do differently ${dim('(esc)')}`,
    ),
  },
};
