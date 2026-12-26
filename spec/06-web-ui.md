# 06 — Web UI

*Status: **Descriptive** — this chapter states what the app is for and the constraints it
must never break. Interaction detail deliberately lives in the code and its vitest suite,
which move faster than prose can follow. See SPEC.md.*

## What it is

A single-page static app that is the interface to the engine: a structured
editor for a v2 config, and a reader for the results of running it. The user should be
able to plan without ever learning the YAML format, and to leave with the YAML if they
want it.

Anything it computes, it computes by calling
the engine — the frontend edits configs and renders results, and holds no finance math of
its own (chapter 02).

## Constraints (normative)

These are the properties that must survive any redesign:

- **All computation is in-browser**, through the WASM engine. No backend, no compute
  endpoint, no upload API.
- **Nothing the user enters leaves their machine.** No network calls at runtime beyond
  the app's own assets. Uploaded configs are read locally. No telemetry, no analytics,
  no external fonts or CDNs.
- **Persistence is localStorage only**, and always optional to the engine: editor state
  under a versioned key, theme choice, optimizer toggle. Corrupt or version-mismatched
  state falls back to the starter config rather than failing. A draft saved before a
  setting existed restores with that setting blank, not discarded; one saved before
  choices existed restores as a plan with none. No cookies, no external storage.
- **It must work from any path prefix** with no configuration: relative URLs for every
  asset including the WASM binary. A host serves `index.html` for the deploy root and
  needs no rewrite rules — the app is a single page with no client-side routing, and no
  view needs to be deep-linkable (chapter 02, "Build artifacts").
- **Accessible by construction**: semantic roles, keyboard operability, `aria-*` on tabs,
  tooltips and status regions. This is a floor, not an aspiration.
- **Engine warnings never block a run.** Only hard config errors stop a forecast, and
  they never cost the reader their editor state.
- **A problem is shown where it is, for as long as it is true.** The engine checks the
  plan on every edit (chapter 02, "Problems JSON"), and each error or warning appears
  under the field it is about. A warning is styled more quietly than an error and
  begins "Warning: ". An entry that is collapsed says when something inside it needs
  attention. Nothing typed is discarded or corrected in silence: text that is not a
  number stays in its field with its error. A pasted number loses only the marks around
  it (a currency symbol, separators that group its thousands, a percent sign) and stays
  negative when it is written with a typeset minus or in parentheses. Text that could be
  another amount without its marks, such as a decimal comma, stays with its error. A failure that belongs to no field
  appears beside the control that started the action, added to the text there, never
  in place of it. Only what concerns the whole app is a page banner: an engine that
  did not load, a saved draft that could not be restored, a browser that is not saving
  the plan. There is no list of dismissable messages.

## Capabilities

The app covers, at a coarse grain:

- A **config editor** — simulation settings (including the interest rate cash earns
  and the plan's inflation rate),
  the baseline (the config's `common` events / loans / investments / assets), choices
  with their options, and scenarios with their selections, their own events / loans /
  investments / assets and per-event optimizer blocks. A loan picks the asset it is
  secured on under "Secured on", from every asset name in the plan; once secured, its
  own sale fields are hidden unless they hold something, in place of a line saying the
  loan is paid off when the asset is sold. Existing entries appear as compact
  summaries and open into inline forms. Several entries can stay open, and each list
  offers Expand all / Collapse all. Adding or duplicating an entry opens it and focuses
  its name; jumping to an optimized event reveals its form. Collapsing an entry
  preserves its values; existing inline field errors are also signposted on the summary,
  including errors in nested schedules. Summaries describe configured values and
  schedules, never calculated payments or forecast returns. Loan terms, insurance, early
  payoff, and investment tax settings are grouped within the forms. Every field carries
  a help affordance explaining its semantics; where a field has meaning defined in
  chapter 03, the help says what that chapter says. A help opens on a brief of at most
  20 words saying what the field does. The rest, every assumption and limit the
  simulation applies, waits behind "Show more" in at most 80 words, and folds away
  again whenever the help closes. An open help lies over the form and moves no control
  beside it. A field asks a phone for the
  keyboard its value needs: the full one where a number may be negative, and for a
  month the number pad, with the field supplying the dash that pad lacks.
- **Growth** (chapter 03, "Growth") — every event amount (cash-flow events, extra
  principal payments, contributions and withdrawals by amount), a loan's escrow and a
  guardrail's floor has a "Growth" dropdown: "Stays the same" (the default, written by
  leaving the key out), "With inflation", or "At its own rate", which adds a "Yearly
  growth" field. A blank yearly rate is reported under that field and holds the run,
  since the plan has no way to carry it. The engine's problems with a growth appear
  under the rate when there is one and under the dropdown otherwise. A percentage
  withdrawal and a debt-free guardrail show the dropdown only when the plan already
  gives them a growth, so its warning has a place. A growth the editor cannot offer is
  shown as written with its error. A collapsed entry that grows says how ("With
  inflation", "4% a year"). The help for these fields and for the inflation rate
  states the assumptions: amounts in the start month's prices, a yearly step on the
  plan's anniversaries, and fixed amounts staying the same in nominal dollars; the
  help for each interest and return rate says it is nominal.
- **Guardrails** (chapter 03, "Guardrails") — a section of the plan's guardrails, after
  the simulation settings, each an entry like any other. A new guardrail is a cash
  floor with nothing else entered; its fields are its name, its kind ("Cash floor",
  "Debt-free" or "Investments last") and the optional start and end months it covers,
  whose help says to start a balance still being built from the month it is expected.
  A cash floor adds its floor, which may be negative. A debt-free names its start
  month "Debt-free from" and requires it, and lists the plan's loans as checkboxes,
  every loan when none is ticked. An investments-last lists the plan's investments as
  checkboxes, of which at least one must be ticked, and adds an optional "Never below"
  amount, empty for "never emptied". The checkboxes offer each loan or investment
  name written anywhere in the plan, once: in the baseline, an option's added entries
  or a scenario's own entries. A listed name the plan does not have stays ticked
  beside the others, with the engine's error under it, until it is unticked.
  An explicitly empty loan list from an uploaded plan keeps its error and offers
  "Use every loan" to remove the list, even when the plan has no loans to tick.
  Collapsed, a guardrail says what it checks and over which months. A kind the editor
  cannot offer, from an uploaded plan, is shown as written with the engine's error,
  and names or an amount its kind does not use are shown with their warning and a way
  to take them away; nothing is dropped in silence.
- **Shocks** (chapter 03, "Shocks") — a section of the plan's shocks, after the
  guardrails, each an entry like any other. A new shock has a name, an optional start
  month ("Simulation start" when blank) and one effect, an events change, with nothing
  entered. "Add effect" adds another, and each effect can be removed. An effect's kind
  is a dropdown of "Events change", "Cost", "Market fall", "Returns change" and
  "Inflation change", and
  the effect shows the fields its kind uses: for an events change, the plan's events
  and the investments whose contributions change, as checkboxes, a "Change" in
  percent, which may be negative, and its months; for a cost, its amount, growth and
  optional months; for a market fall, its drop and the investments and assets it
  falls on, as checkboxes, every investment when none is ticked and no asset unless
  ticked; for a returns change, its rate, its months and the investments it reaches,
  every investment when none is ticked; for an inflation change, its yearly rate and
  its months. The checkboxes offer each name written
  anywhere in the plan, once, as a guardrail's do. Collapsed, a shock lists its
  effects' kinds and its start month. A kind the editor cannot offer is shown as
  written with its error, and settings the kind does not use, such as those left
  after its kind changed, are shown with their warning and a way to take them away.
  A problem with an effect as a whole is shown at the top of the effect. The help
  says that a fall comes after the month's growth, that effects run from the start
  month, that a returns change is an APR, that a cost's growth counts from the plan's
  start, that an inflation change moves everything that follows inflation and leaves
  prices at the level they reach when it ends, and that a shock changes no guardrail
  and is not optimized.
- **Choices** (chapter 03, "Choices") — each choice is a section holding its options.
  An option is an entry like any other: collapsed, it says what it adds, changes and
  removes and which scenarios pick it, so its reach is known before it is edited. Open,
  it holds the entries it adds (no optimizer on its events) and the baseline entries it
  changes or removes. A change is edited in the baseline entry's own form, filled with
  the values the entry has on that path: editing a field makes it part of the change,
  emptying one takes it away, each changed field is listed beside the baseline's value
  with a way back to it, and every field left alone follows the baseline. The entry's
  name is not editable there. Each scenario picks one option per choice from a
  dropdown, in choice order. The editor keeps a plan valid as it is built, in place of
  only reporting what the engine would refuse: a new choice starts with one option that
  changes nothing, selected by every scenario, so no forecast moves; a new scenario
  picks the first option of each choice and a duplicate keeps its picks; an option a
  scenario picks, or a choice's last option, cannot be removed; and the control that
  picks a baseline entry to change or remove is a search box over the baseline: typing
  part of a name narrows the list, which lets only entries the option may target be
  picked and names the reason beside the rest. Renaming a choice, an option or a targeted baseline
  entry keeps selections and targets intact. What the editor cannot make valid it keeps
  and flags, never drops or repairs: a target the baseline does not have stays under the
  name as written, and a scenario with no pick for a choice shows that dropdown unset.
- **Running forecasts**, with a busy indicator. A run asked for while the plan has
  errors is refused where it was started: the bar counts them and offers to go to the
  first, opening whatever holds it. The warnings of a run come with its results. The editor is long and a tweak is
  usually followed by a run, so the run action stays reachable from any scroll position
  rather than only from the top of the page.
- **Working with the optimizer** — one place to switch it on, to see which events
  carry an optimizer directive, and to jump to each of them, so the switch is never
  blind. Editing is where a run is shaped and started; reading results is not.
  A run reports what the optimizer chose but never edits the plan itself: each adjustment
  is applied to the plan only when the reader asks, and the results say plainly that the
  plan still holds their own values until then. After an edit, an adjustment still
  applies to the event it was chosen for and to no other. Applied to a one-off event, a
  chosen month becomes both its start and its end, which the adjustment says; once either
  month was edited since the run, it asks for another run in place of offering to apply. Any download that would carry unapplied adjustments says so,
  so the plan on screen and the file that leaves the app never disagree in silence.
  An optimizer block's **Held to** select offers "Emergency fund", the default, which
  writes no key, and then each of the plan's guardrails by name. A name the plan no
  longer has stays selected, with the engine's error under the select, until the
  reader picks another. Each adjustment says what it was held to: against the
  emergency fund, `floor · min cash · headroom`; against a cash floor or a lasts,
  `held to <name> · floor · lowest cash` (or `lowest balance`) ` · headroom`; against a
  debt-free, `held to <name>` with the guardrail's own wording for when the debt clears.
- **Results** — a run in which no scenario is active says so and shows nothing else.
  Otherwise, per-scenario summary (emergency fund, optimizer adjustments), a chart of
  liquid and total over time, and the full month-by-month table. The table initially
  shows Date, Liquid, and Total. For a path that owes something or holds an asset in
  some month, the chart adds net worth as a dashed third line, which is not tinted below
  zero, the table adds Debt (what its loans still owe) and Net worth, and the chart's
  heading says that net worth is cash, investments and the listed assets less what the
  loans owe. A path that holds an asset also has Assets (before Debt) and Equity (after
  Net worth) columns, and the heading adds what equity is. A path that owes and holds
  nothing has a net worth equal to its total and shows none of these. The table's
  frame scrolls only sideways and its rows only up and down, with the header row
  staying at the top, so a swipe on a phone moves it along one axis at a time. Months with notes have an arrow and a disclosure
  button; clicking or tapping anywhere on that summary row, or activating its button
  with the keyboard, reveals the engine's notes as a list below it. Several months
  can stay open. Months without notes have no disclosure; switching scenarios or
  running a new forecast closes the details. CSV exports still contain all notes.
  With two or more scenarios, a Compare entry follows the scenario tabs and draws every
  scenario on one chart, in the plan's order, for one series at a time: the total first,
  with a control to switch to liquid, and to net worth when some scenario owes
  or holds something; net worth comes with the same sentence on what it counts. Its vertical scale fits every scenario, including
  one whose cash goes negative. Its legend names each scenario and doubles as the month
  readout: it lists every scenario's value for the month under the pointer, a tap, or
  the keyboard cursor, and for the final month otherwise. A plan with one scenario has
  no Compare entry. An isolated recorded month is drawn as a point so a plan
  containing only one month remains visible. Under the chart, a table of key
  figures has one row per scenario, in the plan's order: the lowest cash and the month
  it is reached, cash and total at the end of the plan, net worth at the end when some
  scenario owes or holds something, and the emergency-fund shortfall or surplus. The emergency-fund column is left out when the recommendation
  is disabled, never shown as zero. When the plan has guardrails, a second table under
  the key figures has a row per scenario and a column per guardrail: whether it holds,
  the month it first breaks, its tightest month and the margin there, as an amount to
  spare or short, or for an investments-last without an amount as the amount left. A
  debt-free says instead the month it is debt-free from and the months to spare or
  late ("right on time" at none), and on a breach what is owed then, or that debt is
  still owed at the end of the window. "Does not apply" is said as such, never as
  holding. The wording follows the guardrails of the plan the results came from. A scenario's own
  view lists its guardrails the same way beside its emergency fund, and the flip panel
  shows the scenario's results and the flipped path's in one table. Nothing about a
  guardrail is computed in the app; it formats what the engine reported. A row leads to its scenario's own view: choosing
  the scenario's name, or anywhere on its row, selects that scenario's tab and moves
  focus to it. Under the key figures, the difference between two scenarios: two
  pickers choose one scenario and the scenario to subtract from it, starting with the
  plan's first two, and choosing the scenario the other picker holds swaps them, so a
  scenario is never compared with itself. For the total and for liquid, and for net worth
  when some scenario owes or holds something, it lists the break-even months, each with the
  scenario that moves ahead, or says that the lead never changes hands; a chart draws
  the differences over time with the same month
  readout as a scenario's own chart, tinting the months a difference is below zero.
  The comparison shows only figures the engine reported.
  When the plan has choices, a scenario's own view also offers to flip one of them:
  pick a choice and another of its options, and the engine compares the scenario with
  that one decision made differently and everything else as it is (chapter 02, Results
  JSON, `flip`). It shows the break-even months and the difference over time, as the
  comparison of two scenarios does, with net worth when some scenario of the run owes
  or holds something or the flipped path's net-worth difference departs from its total's. This works for a plan with one scenario, is left
  out when no choice has another option to switch to, and describes the plan as it was
  run even after the editor has moved on. Reading it changes nothing. The flipped path
  enters the plan only when the reader keeps it, as a copy of the scenario placed after
  it with that one selection changed and a name no other scenario has.
  Keeping requires the plan to be unchanged since the forecast. After an edit, it is
  refused with an explanation beside the Keep button to run the forecast again, while
  the earlier comparison remains readable. The refusal is announced as an alert.
  When the plan has guardrails, a scenario's own view also asks for the **earliest
  month** an event or a loan of its path can take (chapter 04 §11): pick what to move
  (an event's start or end, a one-off event as a whole, or a loan's start, grouped by
  where the entry comes from), the first and last months to try, and the guardrails that
  must hold, those that apply to the scenario ticked at first. The range starts as the
  whole plan, short of the month the entry keeps: a start can move no later than its
  end, an end no earlier than its start. The engine answers with the earliest month
  and the month the plan has; the guardrails that break a month earlier, worded as the
  Guardrails table words them, or that the range's first month already works; every
  stretch of months that works; and each guardrail's months. When no month works it
  says so, and the guardrails' months show why. A question the engine refuses is
  explained beside the button that asked it. Like the flip, it describes the plan as it
  was run, works for a plan with one scenario, is left out when the path has nothing
  to move, and changes nothing in the plan.
  A plan with guardrails also offers **Breaking point** on each scenario's own
  view. Choose an assumption, a guardrail that applies, a direction, a limit and an
  increment. Maximum values starts at 500 and can be changed from 1 through 5,000.
  The forecast value is shown under the assumption. If the optimizer ran, the panel
  says whether the search uses its adjusted values. The answer names
  the first tested failure and its distance and breach month, says that the
  guardrail already breaks, or says that all tested values hold through the limit.
  A scenario with no applicable guardrail says so there. Request errors appear
  beside the search button. The answer describes the forecast as run and leaves
  the plan and downloads intact.
  When the plan has shocks, the assumption list puts the forecast's assumptions
  under Assumptions and the scenario's shock sizes under Shock sizes (chapter 04
  §14), each named by its shock, its effect (numbered when the shock has two of
  one kind) and its size. An effect that reaches nothing on the scenario is not
  listed. In place of the forecast value, the hint gives where the search starts
  and the size as written, such as "This shock uses a 35% fall", and says when a
  returns change's investments have different own rates, so no distance is
  given. Direction offers only Increase for a fall or months and only Decrease
  for a returns rate, and starts toward the size as written. Limits and
  increments are in percent, percentage points for a rate, or months. The answer
  gives the breaking size and its distance from no change, no fall, no months,
  the plan's inflation rate or the investments' own rate, or says the guardrail
  already breaks at the starting value.
  Below it, **Rank assumptions** chooses a guardrail that applies and searches
  every assumption of the scenario over its default range (chapter 04 §14), one
  at a time, repainting between them. A progress line beside the button counts the
  assumptions searched, and Stop ends the ranking between assumptions, keeping what
  finished and saying the ranking is incomplete. Answers appear as they finish, in
  two lists: Event amounts, compared by percent of the planned amount, and Rates,
  the investment returns and the cash interest rate, compared by percentage points.
  Within each list, first failures come first, from the smallest distance, with
  ties in the order of the assumptions; then those that held through their limit;
  then those not ranked, each with its reason. Only first failures are numbered.
  A row names the assumption and gives its breaking value, its distance from the
  planned value and the guardrail's first breach month, or the limit it held
  through. A guardrail that already breaks at the forecast says so once, with no
  lists. When the optimizer adjusted the scenario, the ranking says it starts from
  the adjusted values. Changing the guardrail, editing the plan or running the
  forecast again clears the ranking. An error from a search appears beside the
  button and stops the ranking.
  When the plan has shocks, a scenario's own view has a **Shocks** table under its
  summary: the scenario as it is first, then a row per shock, with the lowest cash and
  its month, the ending total, the ending net worth when the path owes or holds
  something, and a column per guardrail worded as the Guardrails table words them. A
  shock whose effects name nothing on the path says so under its name ("Effect 2
  names nothing on this path"). Read in today's dollars, when a shock of the plan has
  an inflation change, the section says that such a shock is read at its own prices,
  not the plan's. Beneath it, a dropdown chooses a shock, the first at
  first, and a chart draws its difference from the scenario over time for cash,
  total and net worth when the path has a balance, with the difference chart's month
  readout and no break-even months. The comparison of scenarios ends with a second
  Shocks table, a row per scenario and a column per shock, that says which guardrails
  each shock breaks there or that none does. The CSV carries no shock. A plan without
  shocks shows none of this.
  When the plan has shocks and guardrails, a scenario's own view follows its Shocks
  section with **Worst timing** (chapter 04 §15): in which start month a shock hurts a
  guardrail most. It offers the shocks that reach something on the scenario, the
  guardrails that apply to it, and the first and last start months to try, which begin
  as the whole plan, or as its first 600 months when it is longer. The line beside the
  button says how many start months will be tried. The answer names the worst start
  month and any that are as bad, and sets four outcomes side by side, worded as the
  Guardrails table words them with the months in breach: the worst month's, the least
  harmful month's, the plan's own month's when the range has it, and the scenario's
  without the shock. It then says which start months break the guardrail, and charts
  the outcome by start month, with those tinted, the worst marked and the difference
  chart's month readout. The chart draws the margin; for an investments-last without an
  amount, or a debt-free, that some start month breaks, it draws the months in breach,
  and for a debt-free that none breaks, the months to spare. When every start month
  gives the same outcome, the answer says that the start month makes no difference and
  draws no chart; when their dates still differ, the outcome it shows names the start month
  it is for. When the optimizer adjusted the scenario, the panel says it uses the
  adjusted values. Changing the question or running the forecast again clears the
  answer; a refused question is explained beside the button. Like the other questions,
  it describes the plan as it was run and changes nothing in it.
  Editing the config
  marks all of these as describing an earlier version of the plan; they stay readable,
  being the baseline the next run will be compared against.
  When the plan has an inflation rate other than 0, the results header offers two
  readings beside Download CSV, each drawn as a button with the chosen one in the
  accent: Nominal, where it starts, and Today's dollars, the
  plan's start month's prices (chapter 04 §12). The second names that month ("Today's
  dollars (June 2026)") unless it is the current month. The choice switches every
  amount on the results page, the tabs' sparklines, the chart, the table, the key figures,
  guardrails, optimizer figures, shocks, the comparison, the flip, the earliest month and the worst timing, to the
  engine's second set. Months, results and notes stay as they are. A flip, an
  earliest-month or a worst-timing answer already shown keeps its question and switches
  with the rest; the worst start month can then be another one, since each reading
  compares its own amounts.
  Breaking-point inputs and answers use the units of the plan.
  The choice lasts across runs while the page is open and is not saved with the plan.
  A plan without a rate has no such choice. The CSV download is the same whichever
  reading is shown: it carries both (chapter 05).
- **Getting data in and out** — uploading a version 2 config (choices and
  selections are kept; a file with no `version` field or in the older finance-forecast
  format is refused with an explanation). A file the engine finds errors in still loads
  when the editor can hold what is wrong, to be put right under its field. A file with a
  value the editor has no way to hold, such as words for an amount, is refused, naming
  the value, since loading it without the value would make another plan of it. A
  setting the engine does not know is left out and named in the status line. The
  engine-serialized v2 YAML and the engine-rendered CSV (chapter 05) can be downloaded.
- **Resetting** to a built-in starter config, and a System / Light / Dark theme. The
  starter lists a car as an asset, with its car loan secured on it, so a first
  forecast already shows assets, debt, net worth and equity.

## Presentation

The interface uses warm paper surfaces, evergreen accents, and system serif headings
with sans-serif controls. On wide screens, each editor section has an introduction
beside its fields. This introduction stays pinned below the navigation bar while
its section scrolls, then leaves with the section. On smaller screens introductions
stack above the fields and scroll normally to preserve working space. A pinned
navigation and run bar stays reachable while the plan scrolls. A “Jump to section”
dropdown includes Simulation, Guardrails, Shocks, Baseline, Choices, and Scenarios, with individual choices
nested beneath Choices and individual scenarios beneath Scenarios. The destinations have no active-section highlight. An optimizer
status button shows only On or Off and opens its enable switch and event jump list, or setup guidance when the list
is empty. Only one panel opens at a time; Escape closes it and returns focus to its trigger.
Run Forecast remains directly accessible, including while either panel is open.
Introductions and jump targets allow for the bar's height as it wraps or shows errors. Results use the same palette, with distinct
liquid and total series and separate headings for the chart and monthly table. In the
comparison each scenario's line has its own color and its own dash pattern, so lines
stay distinguishable in both themes and without relying on color, and the same line
marks its row in the key figures. That table stays a table to assistive technology at
every width; on a phone its rows stack, each figure under its column's name, so nothing
scrolls sideways. The scenario tabs
stay on one row that scrolls sideways within the page when there are more than fit,
on any screen width, and choosing a tab brings it fully into view.
System, Light, and Dark themes share this layout. All fonts and illustrations remain
local, with no additional runtime requests. The branching-path illustration is the
project logo; a simplified square version serves the masthead and favicons. On
desktop, the chart title sits inside its card, aligned with the summary card headings.

## User-facing text

The UI is a user-facing surface, so it follows the project's rules for one: no spec
paths, chapter numbers, or other internal references in anything a user can read, and
plain language in place of notation an average person would have to decode (AGENTS.md,
"User-facing text"). Field help may quote chapter 03's *meaning*; it may not cite
chapter 03.
