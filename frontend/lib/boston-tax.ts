const salaries = [
  ["Jayson Tatum", 58456566],
  ["Paul George", 54126380],
  ["Derrick White", 30348000],
  ["Mitchell Robinson", 15044000],
  ["Sam Hauser", 10848215],
  ["Payton Pritchard", 7767857],
  ["Ron Harper Jr.", 3150752],
  ["Chris Cenac Jr.", 2988120],
  ["Hugo Gonzalez", 2923560],
  ["Luka Garza", 2801346],
  ["Mike Conley", 2449421],
] as const;

const options = [
  ["Baylor Scheierman", 2744040],
  ["Neemias Queta", 2667944],
  ["Jordan Walsh", 2406205],
] as const;

const tax = 200428000;
const payroll = salaries.reduce((sum, [, amount]) => sum + amount, 0);
const pending = options.reduce((sum, [, amount]) => sum + amount, 0);
const millions = (value: number) => `$${(value / 1e6).toFixed(1)}M`;
const dollars = (value: number) => `$${value.toLocaleString("en-US")}`;

export const bostonTax = {
  question: "How far is Boston from the luxury tax?",
  date: "Dec 2, 2026",
  season: "2026-27",
  payroll: millions(payroll),
  payrollDollars: payroll,
  optionDollars: pending,
  tax: millions(tax),
  taxDollars: tax,
  gap: millions(tax - payroll),
  share: payroll / tax,
  optionCost: millions(pending),
  withOptions: {
    payroll: millions(payroll + pending),
    gap: millions(tax - payroll - pending),
    share: (payroll + pending) / tax,
  },
  note: `The estimate excludes ${millions(pending)} in pending team options. Counting all three leaves ${millions(tax - payroll - pending)} below the tax line, before other adjustments.`,
  source: "Basketball Reference contracts and NBA tax threshold. Listed salaries only, not a final tax calculation.",
  rows: [
    ...salaries.map(([player, salary]) => ({ player, salary: dollars(salary), amount: salary, option: false })),
    ...options.map(([player, salary]) => ({ player, salary: dollars(salary), amount: salary, option: true })),
  ],
};
