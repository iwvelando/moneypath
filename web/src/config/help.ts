/**
 * Per-field help text, worded from spec/03-config-v2.md (and the per-context
 * rules it lays out). Every editor field, and every field of the earliest-month
 * form, renders one of these through the help affordance.
 */

import type { EventKind } from './types';

/**
 * Help in two tiers (AGENTS.md, "User-facing text"): the brief, one short line
 * that opens with the help and says what the field does, and the more, behind
 * Show more, for every assumption and limit the simulation applies. A help
 * whose essentials fit the brief is a plain string.
 */
export interface Tiered {
  brief: string;
  more: string;
}
export type Help = string | Tiered;

/** The most words a brief, or a help on one line, may have. */
export const BRIEF_WORDS = 20;
/** The most words a help's more may have. */
export const MORE_WORDS = 80;

export const tiered = (brief: string, more: string): Tiered => ({ brief, more });

export function isTiered(help: Help): help is Tiered {
  return typeof help !== 'string';
}

/** Adds to a help's more, so its brief stays first. */
export function withMore(help: Help, more: string): Tiered {
  return isTiered(help) ? tiered(help.brief, `${help.more} ${more}`) : tiered(help, more);
}

/** The whole text of a help, both tiers in order. */
export function helpText(help: Help): string {
  return isTiered(help) ? `${help.brief} ${help.more}` : help;
}

export const HELP = {
  /* simulation */
  startDate:
    'Optional. The first month the simulation reports. When omitted the simulation starts at the current month.',
  endDate:
    'Required. The simulation runs through this month, inclusive. It must not be before the start month.',
  startingCash: tiered(
    'Required. Your cash balance at the end of the month before the start month.',
    'Everything dated in the start month is counted from it. It may be zero or negative (debt); leaving it blank is treated as 0.00 with a warning.',
  ),
  cashInterestRate: tiered(
    'Optional, default 0. The yearly interest rate your cash earns after tax, entered as an APR (4.5 means 4.5%).',
    'One twelfth is added every month to the cash you had at the end of the previous month, so it ' +
      'compounds: 4.5 works out to about 4.59% a year, the APY a bank would advertise. ' +
      'Leave it at 0 for an account that pays nothing, or enter a high-yield savings rate. ' +
      'Only a positive balance earns interest, and it must be at least 0. ' +
      'The rate is nominal: the plan’s inflation rate is applied separately, so do not subtract it.',
  ),
  inflationRate: tiered(
    'Optional, default 0. How much prices rise each year, in percent: 3 means 3% higher a year later.',
    'Only amounts set to grow with inflation follow it. Amounts are in the start month’s prices and ' +
      'step once a year, on its anniversaries; an amount that stays the same keeps the dollars written. ' +
      'It is a yearly change, not an APR. Interest and return rates stay nominal, so do not subtract ' +
      'inflation from them. Any rate but 0 also lets you read results in today’s dollars. ' +
      'It must be more than -100.',
  ),
  emergencyFundMonths:
    'Months of average expenses to target for the emergency-fund recommendation. Default 6; 0 disables the recommendation.',

  /* guardrails */
  guardrailName:
    'Required, and must be unique among guardrails. It labels this guardrail’s result in every scenario.',
  guardrailKind: tiered(
    'What the guardrail checks.',
    'A cash floor checks that your cash never falls below an amount. Debt-free checks that nothing is owed on your loans from a month on. Investments last checks that the investments you pick are never emptied, or never fall below an amount. A guardrail never stops a forecast: each scenario reports whether it holds, the first month it breaks, and the month it comes closest to breaking.',
  ),
  guardrailAmount: tiered(
    'Required for a cash floor. Your cash must hold at least this much at every month-end the guardrail covers.',
    'Cash is compared with it to the cent, in the start month too, after that month’s own income and spending. The same amount applies in every month unless it is set to grow. It may be negative, to mean “never more than this much overdrawn”.',
  ),
  guardrailGrowth: tiered(
    'How the floor changes each year: it stays the same, follows inflation, or grows at its own rate.',
    'Write the amount in the start month’s prices. The floor steps once a year, on the anniversaries ' +
      'of the plan’s start month, counted from the plan’s start even when the guardrail starts ' +
      'checking later. A floor that stays the same holds the same dollars, so it is worth less as ' +
      'prices rise. Growth rates are yearly changes, not APRs.',
  ),
  guardrailStartDate: tiered(
    'Optional. The first month checked. Defaults to the simulation start month.',
    'If the balance is something you are still building up, start from the month you expect to have it: the result then tells you whether you got there and kept it.',
  ),
  guardrailDeadline: tiered(
    'Required for a debt-free guardrail. From this month on, the loans must owe nothing at the end of every month.',
    'That holds through the end month, so a loan taken out after this month breaks it too. The result gives the month the debt was cleared and how many months early or late that was.',
  ),
  guardrailLoans: tiered(
    'The loans that must be paid off. Leave every box unticked to check every loan a scenario has.',
    'A loan a scenario does not have owes nothing there. A loan owes nothing before it starts, and nothing once it is paid off or sold; escrow you keep paying afterwards is not debt.',
  ),
  guardrailInvestments: tiered(
    'Required for an investments-last guardrail. Tick at least one investment.',
    'Their values are added together at the end of every month the guardrail covers. A scenario with none of them is reported as “does not apply”.',
  ),
  guardrailLastsAmount: tiered(
    'Optional. The least the ticked investments together must hold at the end of every month the guardrail covers.',
    'Their total is compared with it to the cent. Leave it empty to mean they must never be emptied. It must be more than 0.',
  ),
  guardrailEndDate: tiered(
    'Optional. The last month checked, inclusive. Defaults to the simulation end month.',
    'Months outside the simulation are not checked, and a guardrail with no month inside it does not apply.',
  ),
  guardrailUnusedNames: tiered(
    'These names from the plan you loaded have no effect, because this kind of guardrail does not use them.',
    'Take them away to tidy the plan.',
  ),
  guardrailUnusedAmount: tiered(
    'This amount from the plan you loaded has no effect, because a debt-free guardrail does not use it.',
    'Take it away to tidy the plan.',
  ),

  /* shocks */
  shockName:
    'Required, and must be unique among shocks. It labels this shock’s results in every scenario.',
  shockStartDate: tiered(
    'Optional. The month every effect of this shock begins. Defaults to the simulation start month.',
    'Each effect lasts its number of months from here, this month included. Months outside the simulation are left out, and a market fall before the start does not happen. Change this one month to ask the same question of another time.',
  ),
  effectKind: tiered(
    'What this effect changes, from the shock’s start month.',
    'An events change moves named income, spending and contributions by a percent. A cost is an expense of its own. A market fall takes a percent off investments, and assets you tick, in one month. A returns change gives investments another rate for a while. An inflation change sets another inflation rate for a while. A shock changes no guardrail and is not optimized: each scenario runs as it is, with the optimizer’s values, and then with the shock.',
  ),
  effectEvents: tiered(
    'The events that change. Each scenario changes the ones it has by these names.',
    'Names come from the baseline, the options and every scenario. A scenario with none of the ticked events or investments is not changed, and its results say the effect names nothing on it.',
  ),
  effectContributions: tiered(
    'The investments whose contributions change by the same percent.',
    'With a lost job, tick the accounts your pay contributes to. A contribution paid from cash that stops takes nothing from cash.',
  ),
  effectPercent: tiered(
    'How much more the ticked entries move: -100 stops them, -50 halves them, 25 adds a quarter.',
    'It applies to every occurrence in the effect’s months, after the entry’s own growth. It must be -100 or more.',
  ),
  effectMonths: tiered(
    'Required. How many months this lasts, from the shock’s start month.',
    'A whole number, 1 or more. Months after the simulation ends are left out.',
  ),
  costAmount: tiered(
    'Required. What the cost takes in each month it lasts, as a negative amount after tax.',
    'It counts as an expense event of the same amount would. It must be less than 0.',
  ),
  costGrowth: tiered(
    'How the amount changes each year: it stays the same, follows inflation, or grows at its own rate.',
    'Write the amount in the start month’s prices. It steps on the anniversaries of the plan’s start, counted from the plan’s start, not the shock’s. Growth rates are yearly changes, not APRs.',
  ),
  costMonths: tiered('Optional. How many months the cost lasts. Defaults to 1, a one-off.', 'A whole number, 1 or more.'),
  fallDrop: tiered(
    'Required. The percent of value lost in the shock’s start month: more than 0, at most 100.',
    'The fall comes after that month’s growth and before its contributions, and it is not taxed. Investments then grow from the lower value. A ticked asset is worth that much less from then on, so a later sale gets less. An asset bought later is bought at its value as written.',
  ),
  fallInvestments: tiered(
    'The investments that fall. Leave every box unticked for every investment a scenario has.',
    'A fall on an investment that funds loan payoffs can delay a payoff that waits for enough savings.',
  ),
  fallAssets: tiered('The assets that fall too. None fall unless ticked.', 'Only an asset held in the shock’s start month falls.'),
  returnsRate: tiered(
    'Required. The yearly rate the investments earn instead of their own while this lasts. It may be negative.',
    'It is an APR, like an investment’s own rate: a twelfth applies each month, so at -1200, the lowest, everything is lost in one. It is nominal, so inflation is not taken off it. Tax rates stay as they are.',
  ),
  returnsInvestments: tiered(
    'The investments that earn this rate. Leave every box unticked for every investment a scenario has.',
    'Each ticked investment earns it in place of its own rate in every month this lasts.',
  ),
  inflationShockRate: tiered(
    'Required. The yearly inflation rate while this lasts, in place of the plan’s. More than -100.',
    'Everything that follows inflation follows these prices: amounts step to them on the plan’s anniversaries, and assets drift with them. Prices keep the level they reach when it ends, then rise at the plan’s rate. Amounts with their own growth rate, loan rates, returns and the cash rate do not change. In today’s dollars, the shocked path is read at its own prices. With no plan rate, amounts that follow inflation change only during it.',
  ),
  effectUnused: tiered(
    'This setting from the plan you loaded has no effect, because this kind of effect does not use it.',
    'Take it away to tidy the plan.',
  ),

  /* scenario */
  scenarioName:
    'Required, and must be unique among scenarios. It labels the scenario in results, notes and CSV columns.',
  scenarioActive:
    'Default on. Inactive scenarios are skipped entirely — no results, no CSV columns.',

  /* choices */
  choiceName:
    'Required, and must be unique among choices. A choice is a decision the plan faces, such as where to live.',
  optionName: tiered(
    'Required, and must be unique within its choice. An option is one way the decision can go.',
    'An option that adds, changes and removes nothing is a valid one: it leaves the baseline as it is.',
  ),
  selection: tiered(
    'The option this scenario takes for this choice. Every scenario picks one option for every choice.',
    'Editing an option changes every scenario that picks it.',
  ),
  baselineTarget: tiered(
    'A baseline entry for this option to change or remove on the paths that pick it.',
    'Type any part of its name to narrow the list. One entry can be changed or removed by the options of one choice only, so an entry another choice already uses is listed but cannot be picked. An entry needs a name that no other baseline entry of its kind shares.',
  ),

  /* event */
  eventName: 'Optional but recommended. Used in notes and warnings so you can tell entries apart.',
  eventFrequency: tiered(
    'Months between occurrences. Default 1 (every month); must be at least 1.',
    'Ignored when the start and end months are the same.',
  ),
  eventStartDate:
    'Optional. The month of the first occurrence. Defaults to the simulation start month.',
  eventEndDate: tiered(
    'Optional. Occurrences continue while they fall on or before this month. Defaults to the simulation end month.',
    'Setting it equal to the start month makes this a one-time event.',
  ),
  eventAmountCashflow: tiered(
    'Signed money value: positive is income (increases cash), negative is spending. Enter income post-tax.',
    'The simulation applies no income tax of its own, so estimate what ' +
      'actually lands in your account. For example, a $1,000 grant at a 25% marginal tax rate ' +
      'should be entered as 750.',
  ),
  growth: tiered(
    'How the amount changes each year: it stays the same, follows inflation, or grows at its own rate.',
    'Write the amount in the start month’s prices. A growing amount steps once a year, on the ' +
      'anniversaries of the plan’s start month, counted from the plan’s start even when this entry ' +
      'starts later. An amount that stays the same keeps the dollars written, so rising prices wear ' +
      'it down. Growth rates are yearly changes, not APRs. Growth has no effect on a percentage withdrawal.',
  ),
  growthRate: tiered(
    'The percent the amount changes each year: 4 means 4% more a year later. A negative rate shrinks it.',
    'It is a yearly change, not an APR, and must be more than -100. The amount is written in the ' +
      'start month’s prices and steps once a year, on the anniversaries of the plan’s start month, ' +
      'counted from the plan’s start. At 0 it stays the same.',
  ),
  eventAmountExtraPrincipal:
    'Must be greater than zero. Money paid toward the loan principal — it leaves your cash.',
  eventAmountContribution:
    'Must be greater than zero. Money added to the account. Percentages are not allowed for contributions.',
  eventAmountWithdrawal:
    'Must be greater than zero. A fixed amount taken out of the account.',
  eventPercentageWithdrawal: tiered(
    'Percent of the current balance to withdraw (after that month’s growth).',
    'Use either an amount or a percentage — never both, and never a mix of the two styles within one investment.',
  ),

  /* loan */
  loanName: 'Required, non-empty. Identifies the loan in notes and warnings.',
  loanPrincipal: 'Required. The original principal, before the down payment is applied.',
  loanDownPayment:
    'Optional, default 0. Paid at the loan start month; must be at least 0 and less than the principal.',
  loanInterestRate: tiered(
    'Required. The loan’s yearly rate (APR): 6.5 means 6.5% a year, charged one twelfth each month.',
    'Zero is allowed. The rate is nominal: the plan’s inflation rate is applied separately and never changes it.',
  ),
  loanTerm: 'Required. Loan length in months; at least 1.',
  loanStartDate: tiered(
    'Required. Month of the first payment.',
    'Loans may start before the simulation window — payments dated before it simply never enter the ledger.',
  ),
  loanEscrow: 'Optional, default 0. Monthly escrow added to each payment; must be at least 0.',
  escrowGrowth: tiered(
    'How the escrow changes each year. Property tax and insurance usually rise with inflation.',
    'Write the escrow in the start month’s prices. It steps once a year, on the anniversaries of the ' +
      'plan’s start month, in every payment and in each December’s bill after a payoff that keeps the ' +
      'property. Escrow that stays the same keeps the dollars written. Growth rates are yearly changes, not APRs.',
  ),
  loanMortgageInsurance: tiered(
    'Optional, default 0. Monthly mortgage insurance added to payments while the remaining/original principal ratio exceeds the cutoff.',
    'With no cutoff set it applies for the whole life of the loan (which raises a warning).',
  ),
  loanMortgageInsuranceCutoff:
    'Optional. Percent between 0 and 100. Mortgage insurance stops once remaining principal falls to this share of the original.',
  loanEarlyPayoffThreshold: tiered(
    'Optional, at least 0. Pays the loan off once cash is at least this much more than the payoff amount.',
    'The payoff amount is the remaining principal plus that month’s interest.',
  ),
  loanEarlyPayoffDate: tiered(
    'Optional. Pay the loan off at this month, for the remaining principal plus that month’s interest.',
    'It should be after the loan start month.',
  ),
  loanAsset: tiered(
    'Optional. The asset this loan is secured on, from the assets your plan lists.',
    'The asset must be on the same path as the loan. Its sale pays the loan off, so a secured loan has ' +
      'no sale of its own, and its first payment must come before the sale. The asset’s equity is its ' +
      'value less what its loans still owe.',
  ),
  loanSellProperty: tiered(
    'Optional. Only meaningful together with an early payoff — on its own it has no effect and raises a warning.',
    'For a property you list as an asset, secure this loan on it and set the asset’s sale month instead. ' +
      'A property you do not list adds nothing to net worth until its sale, when net worth rises by about the price.',
  ),
  loanSellPrice: 'Optional. Defaults to the loan principal when omitted.',
  loanSellCostsNet: 'Optional and signed: positive means closing costs paid at the sale.',
  loanExtraPrincipalPayments:
    'Optional list of events, each with an amount greater than zero, paid toward principal.',

  /* asset */
  assetName: 'Required, and unique on each path. A loan names it under “Secured on”.',
  assetValue: tiered(
    'Required, more than 0. Its worth in its first month: the plan’s start, or the month it is bought.',
    'Write it in that month’s prices; from there it changes by its appreciation. The value counts toward ' +
      'net worth, never toward liquid or total.',
  ),
  appreciation: tiered(
    'How the value changes each year: it stays the same, follows inflation, or changes at its own rate.',
    'It is a yearly change, as house prices are quoted, not an APR. It is applied a little each month, ' +
      'counted from the asset’s first month, so the value never jumps on an anniversary, and an asset that ' +
      'follows inflation keeps its value in today’s dollars. A value that stays the same keeps the dollars ' +
      'written, so rising prices wear it down.',
  ),
  appreciationRate: tiered(
    'The percent the value changes each year: 3 means 3% more a year later. A negative rate is a loss.',
    'It must be more than -100; a car might lose 15 a year. It is a yearly change, not an APR, applied a ' +
      'little each month from the asset’s first month.',
  ),
  assetStartDate: tiered(
    'Optional. The month it is bought. Leave it empty for something owned from the start.',
    'Buying it charges nothing to cash: write the down payment on its loan, or a one-off event for a ' +
      'cash purchase. A month before the plan’s start means it is owned from the start.',
  ),
  assetSellDate: tiered(
    'Optional. The month it is sold, at its value then. Leave it empty to keep it.',
    'It must be after the asset’s first month. The sale pays off every loan secured on the asset, ' +
      'refunds the year’s escrow and pays the selling costs, all as one payment. If a loan’s escrow ' +
      'continued after it was paid off, the sale bills that escrow for each month of its year so far.',
  ),
  assetSellCosts: tiered(
    'Optional, default 0. Selling costs as a percent of the value at the sale, at least 0 and below 100.',
    'A fixed closing cost can be written as a one-off event in the sale month.',
  ),

  /* investment */
  investmentName: 'Required, and unique within its list.',
  investmentStartingValue: tiered(
    'Optional, default 0, at least 0. The balance at the end of the month before the start month.',
    'Like starting cash, it grows from the start month on.',
  ),
  investmentAnnualReturnRate: tiered(
    'Optional, default 0. The yearly return, entered like an APR. It may be negative, down to -1200.',
    'One twelfth is applied each month, so it compounds to slightly more over a year (7 grows about 7.23% a year). To model an average annual return of exactly 7%, enter 6.78. The rate is nominal: the plan’s inflation rate is applied separately, so do not subtract inflation from it.',
  ),
  investmentTaxRate: tiered(
    'Optional, default 0. Percent applied to positive monthly growth, modelling tax drag on gains.',
    'Must be at least 0 and less than 100.',
  ),
  investmentWithdrawalTaxRate:
    'Optional, default 0. Percent applied to the growth portion of withdrawals. Must be at least 0 and less than 100.',
  investmentContributionsFromCash: tiered(
    'Default off. When on, contributions are deducted from simulated cash (post-tax money).',
    'When off they come from outside the simulation, e.g. a payroll deduction.',
  ),
  investmentFundLoanPayoffs: tiered(
    'Default off. When on, this account helps pay loans off early: it is liquidated to cover what cash cannot.',
    'Its after-tax liquidation value counts toward loan early-payoff threshold checks. Intended for taxable accounts — do not flag retirement accounts, since the engine applies only the withdrawal tax rate and no penalties.',
  ),

  /* optimizer */
  optimizeBlock: tiered(
    'Available on scenario events only.',
    'When adjusting a negative amount, the optimizer finds the largest affordable expense within your bounds while the scenario stays within what the value is held to: the emergency-fund floor, or a guardrail you choose. For other targets, it finds the smallest change from what you configured that keeps to it. It tries evenly spaced values as well as your bounds, so only a very narrow range that works can be missed.',
  ),
  optimizeField: tiered(
    'Which field to adjust: amount, frequency, start month or end month.',
    'For a negative amount, finds the largest affordable expense within your bounds. For other targets, finds the smallest change needed to keep to what the value is held to. A one-off event, whose start and end are the same month, moves as a whole, whichever of the two you pick. A month or a frequency at which the event would not happen inside the plan is never chosen.',
  ),
  optimizeMin: 'Required lower bound for amount or frequency. For frequency, a whole number from 1 to 1,000,000,000.',
  optimizeMax: 'Required upper bound for amount or frequency, greater than the lower bound. For frequency, a whole number up to 1,000,000,000.',
  optimizeMinDate: tiered(
    'Required inclusive lower bound month for a start- or end-month search.',
    'For an event that repeats, an end-month search never tries a month before its start, even when this bound is earlier. An event that happens once can move earlier than it is now. A month in which the event would not happen inside the plan is not tried.',
  ),
  optimizeMaxDate: tiered(
    'Required inclusive upper bound month; it must not be before the lower bound.',
    'For an event that repeats, a start-month search never tries a month after its end, even when this bound is later. An event that happens once can move later than it is now. A month in which the event would not happen inside the plan is not tried.',
  ),
  optimizeTolerance: tiered(
    'Optional. How close the search must get before stopping.',
    'Defaults to 0.01 for amount and 1 (month or count) otherwise. Amounts are searched in whole cents, so asking for less than a cent changes nothing.',
  ),
  optimizeMaxIterations: tiered(
    'Optional, default 50. Caps how many values the search tries while narrowing in on its answer.',
    'The search also tries your bounds and up to 63 evenly spaced values on the way to each. Those are not counted.',
  ),
  optimizeGuardrail: tiered(
    'What the value is held to.',
    'The emergency fund keeps cash at or above this scenario’s emergency-fund target once it is reached. A guardrail must hold in every month it checks, on this scenario. When a scenario has several optimized events, each one also keeps what those listed before it are held to.',
  ),

  /* earliest month */
  earliestTarget: tiered(
    'The month to move.',
    'An event’s start or end moves on its own; a one-off event moves as a whole; a loan’s start moves its whole schedule. Everything else stays as your plan has it.',
  ),
  earliestFrom: 'The first month to try. Every month from here to the last one is tried in turn.',
  earliestTo: 'The last month to try.',
  earliestGuardrails: tiered(
    'A month works when every guardrail ticked here holds in it.',
    'A guardrail that does not apply to this scenario starts unticked.',
  ),

  /* worst timing */
  worstTimingShock: tiered(
    'The shock to move. All of its effects start together, in each month tried.',
    'Its sizes and lengths stay as your plan has them, and no other shock is laid over the scenario. Near the end of the plan only part of a shock fits, so late months can look mild.',
  ),
  worstTimingGuardrail: tiered(
    'What each start month is judged by: the one that leaves this guardrail furthest short is worst.',
    'Breaking it is worse than holding it. Between two breaks, the larger shortfall is worse, and between equal shortfalls, the one with more months in breach. For a debt-free, clearing the debt later is worse, and never clearing it is worst. In today’s dollars, shortfalls are compared in today’s dollars, so another month can be worst.',
  ),
  worstTimingFrom: tiered(
    'The first start month to try. Every month from here to the last one is tried.',
    'Up to 600 start months can be tried at a time, which is 50 years.',
  ),
  worstTimingTo: 'The last start month to try.',

  /* results */
  netWorth: 'Net worth is cash, investments and the assets you list, less what your loans still owe.',
  equity: 'Equity is what your listed assets are worth, less what the loans secured on them still owe.',
} satisfies Record<string, Help>;

export type HelpKey = keyof typeof HELP;

export function eventAmountHelp(kind: EventKind): Help {
  switch (kind) {
    case 'extraPrincipalPayment':
      return HELP.eventAmountExtraPrincipal;
    case 'contribution':
      return HELP.eventAmountContribution;
    case 'withdrawal':
      return HELP.eventAmountWithdrawal;
    default:
      return HELP.eventAmountCashflow;
  }
}

export const EVENT_KIND_LABEL: Record<EventKind, string> = {
  cashflow: 'Event',
  extraPrincipalPayment: 'Extra principal payment',
  contribution: 'Contribution',
  withdrawal: 'Withdrawal',
};
