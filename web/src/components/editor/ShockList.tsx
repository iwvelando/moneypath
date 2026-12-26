import { EditorCard, EditorFields, useEditorCards, type EditorCardState } from './EditorCard';
import { NameChecklist, Unused, UnusedNames, type EntryNames } from './GuardrailList';
import { shockSummary } from './summaries';
import { HELP } from '../../config/help';
import {
  cloneShock,
  emptyEffect,
  emptyGrowth,
  emptyShock,
  type EffectModel,
  type ShockModel,
} from '../../config/types';
import { formatMoney } from '../../util/format';
import { MonthField, NumberField, SelectField, TextField } from '../fields';
import { GrowthField } from '../GrowthField';
import { At, PathProblems } from '../problems';

export const EFFECT_KINDS = [
  { value: 'events', label: 'Events change' },
  { value: 'cost', label: 'Cost' },
  { value: 'marketFall', label: 'Market fall' },
  { value: 'returns', label: 'Returns change' },
  { value: 'inflation', label: 'Inflation change' },
] as const;

/** The reader's name for an effect's kind, or the kind as written. */
export function effectKindLabel(kind: string): string {
  return EFFECT_KINDS.find((k) => k.value === kind)?.label ?? (kind.trim() || 'Kind not set');
}

type NameList = 'events' | 'contributions' | 'investments' | 'assets';
type Setting = 'percent' | 'amount' | 'drop' | 'annualReturnRate' | 'inflationRate' | 'months';

/** The settings each kind uses; anything else it is given is shown as unused. */
const USES: Record<string, ReadonlySet<string>> = {
  events: new Set(['events', 'contributions', 'percent', 'months']),
  cost: new Set(['amount', 'growth', 'months']),
  marketFall: new Set(['investments', 'assets', 'drop']),
  returns: new Set(['investments', 'annualReturnRate', 'months']),
  inflation: new Set(['inflationRate', 'months']),
};

const LIST_LABELS: Record<NameList, string> = {
  events: 'Events',
  contributions: 'Contributions to',
  investments: 'Investments',
  assets: 'Assets',
};

const SETTING_LABELS: Record<Setting, string> = {
  percent: 'Change',
  amount: 'Amount',
  drop: 'Drop',
  annualReturnRate: 'Return rate',
  inflationRate: 'Inflation rate',
  months: 'Months',
};

interface EffectFieldsProps {
  effect: EffectModel;
  index: number;
  names: EntryNames;
  onChange: (effect: EffectModel) => void;
  onRemove: () => void;
}

/** One effect of a shock, at `effects.<j>` inside the shock's path. */
function EffectFields({ effect, index, names, onChange, onRemove }: EffectFieldsProps) {
  const patch = (changes: Partial<EffectModel>) => onChange({ ...effect, ...changes });
  const known = EFFECT_KINDS.some((kind) => kind.value === effect.kind);
  // A kind the editor cannot offer is shown as written, for the engine's error to explain.
  const kinds =
    known || effect.kind === '' ? EFFECT_KINDS : [...EFFECT_KINDS, { value: effect.kind, label: effect.kind, disabled: true }];
  const uses = USES[effect.kind];
  const title = `Effect ${index + 1}`;

  const unusedLists = (['events', 'contributions', 'investments', 'assets'] as const).filter(
    (key) => uses !== undefined && !uses.has(key) && effect[key] !== null,
  );
  const unusedSettings = (['percent', 'amount', 'drop', 'annualReturnRate', 'inflationRate', 'months'] as const).filter(
    (key) => uses !== undefined && !uses.has(key) && effect[key] !== null,
  );

  return (
    <li class="shock-effect">
      <fieldset class="shock-effect__fields">
        <legend class="shock-effect__legend">
          {title}: {effectKindLabel(effect.kind)}
        </legend>
        <PathProblems />
        <div class="field-grid">
          <SelectField<string>
            field="kind"
            label="Kind"
            help={HELP.effectKind}
            value={effect.kind}
            placeholder={effect.kind === '' ? 'Pick a kind' : undefined}
            options={kinds}
            onChange={(kind) => patch({ kind })}
          />
          {effect.kind === 'events' ? (
            <>
              <NumberField
                field="percent"
                label="Change"
                help={HELP.effectPercent}
                value={effect.percent}
                step={10}
                signed
                suffix="%"
                placeholder="-100"
                onChange={(percent) => patch({ percent })}
              />
              <NumberField
                field="months"
                label="Months"
                help={HELP.effectMonths}
                value={effect.months}
                step={1}
                suffix="months"
                onChange={(months) => patch({ months })}
              />
            </>
          ) : null}
          {effect.kind === 'cost' ? (
            <>
              <NumberField
                field="amount"
                label="Amount"
                help={HELP.costAmount}
                value={effect.amount}
                step={500}
                signed
                placeholder="-5000"
                onChange={(amount) => patch({ amount })}
              />
              <GrowthField label="Growth" help={HELP.costGrowth} field="growth" value={effect.growth} onChange={(growth) => patch({ growth })} />
              <NumberField
                field="months"
                label="Months"
                help={HELP.costMonths}
                value={effect.months}
                step={1}
                suffix="months"
                placeholder="1"
                onChange={(months) => patch({ months })}
              />
            </>
          ) : null}
          {effect.kind === 'marketFall' ? (
            <NumberField
              field="drop"
              label="Drop"
              help={HELP.fallDrop}
              value={effect.drop}
              step={5}
              suffix="%"
              placeholder="35"
              onChange={(drop) => patch({ drop })}
            />
          ) : null}
          {effect.kind === 'returns' ? (
            <>
              <NumberField
                field="annualReturnRate"
                label="Return rate"
                help={HELP.returnsRate}
                value={effect.annualReturnRate}
                step={0.5}
                signed
                suffix="% a year"
                placeholder="0"
                onChange={(annualReturnRate) => patch({ annualReturnRate })}
              />
              <NumberField
                field="months"
                label="Months"
                help={HELP.effectMonths}
                value={effect.months}
                step={1}
                suffix="months"
                onChange={(months) => patch({ months })}
              />
            </>
          ) : null}
          {effect.kind === 'inflation' ? (
            <>
              <NumberField
                field="inflationRate"
                label="Inflation rate"
                help={HELP.inflationShockRate}
                value={effect.inflationRate}
                step={0.5}
                signed
                suffix="% a year"
                placeholder="8"
                onChange={(inflationRate) => patch({ inflationRate })}
              />
              <NumberField
                field="months"
                label="Months"
                help={HELP.effectMonths}
                value={effect.months}
                step={1}
                suffix="months"
                onChange={(months) => patch({ months })}
              />
            </>
          ) : null}
        </div>
        {effect.kind === 'events' ? (
          <>
            <NameChecklist
              field="events"
              label="Events"
              help={HELP.effectEvents}
              hint="Tick the events that change, the contributions below, or both."
              listed={effect.events}
              available={names.events}
              none="The plan has no named events yet."
              onChange={(events) => patch({ events })}
            />
            <NameChecklist
              field="contributions"
              label="Contributions to"
              help={HELP.effectContributions}
              hint="Their contributions change by the same percent."
              listed={effect.contributions}
              available={names.investments}
              none="The plan has no investments yet."
              onChange={(contributions) => patch({ contributions })}
            />
          </>
        ) : null}
        {effect.kind === 'marketFall' || effect.kind === 'returns' ? (
          <NameChecklist
            field="investments"
            label="Investments"
            help={effect.kind === 'marketFall' ? HELP.fallInvestments : HELP.returnsInvestments}
            hint="Leave every box unticked for every investment."
            listed={effect.investments}
            available={names.investments}
            none="The plan has no investments yet."
            clearEmptyLabel="Use every investment"
            onChange={(investments) => patch({ investments })}
          />
        ) : null}
        {effect.kind === 'marketFall' ? (
          <NameChecklist
            field="assets"
            label="Assets"
            help={HELP.fallAssets}
            hint="None fall unless ticked."
            listed={effect.assets}
            available={names.assets}
            none="The plan has no assets."
            onChange={(assets) => patch({ assets })}
          />
        ) : null}
        {unusedLists.map((key) => (
          <UnusedNames
            key={key}
            field={key}
            label={LIST_LABELS[key]}
            names={effect[key] ?? []}
            help={HELP.effectUnused}
            onRemove={() => patch({ [key]: null })}
          />
        ))}
        {unusedSettings.map((key) => (
          <Unused
            key={key}
            field={key}
            label={SETTING_LABELS[key]}
            help={HELP.effectUnused}
            text={key === 'amount' ? formatMoney(effect[key]!) : String(effect[key])}
            onRemove={() => patch({ [key]: null })}
          />
        ))}
        {/* Growth only a cost uses; one the plan gives another kind stays for its warning. */}
        {effect.kind !== 'cost' && uses !== undefined && effect.growth.mode !== 'fixed' ? (
          <Unused
            field="growth"
            label="Growth"
            help={HELP.effectUnused}
            text={effect.growth.mode === 'inflation' ? 'Follows inflation' : effect.growth.mode === 'rate' ? `${effect.growth.rate ?? ''}% a year` : effect.growth.mode}
            onRemove={() => patch({ growth: emptyGrowth() })}
          />
        ) : null}
        <p>
          <button type="button" class="btn btn--quiet btn--danger btn--small" aria-label={`Remove ${title.toLowerCase()}`} onClick={onRemove}>
            Remove effect
          </button>
        </p>
      </fieldset>
    </li>
  );
}

interface ShockCardProps extends EditorCardState {
  shock: ShockModel;
  names: EntryNames;
  index: number;
  onChange: (shock: ShockModel) => void;
  onRemove: () => void;
  onDuplicate: () => void;
}

function ShockCard({ shock, names, index, onChange, onRemove, onDuplicate, open, autoFocus, onOpenChange }: ShockCardProps) {
  const title = shock.name.trim() || `Shock ${index + 1}`;
  const patch = (changes: Partial<ShockModel>) => onChange({ ...shock, ...changes });
  return (
    <EditorCard
      id={`shock-${shock.id}`}
      title={title}
      summary={shockSummary(shock)}
      open={open}
      autoFocus={autoFocus}
      onOpenChange={onOpenChange}
      actions={
        <>
          <button type="button" class="btn btn--quiet" aria-label={`Duplicate ${title}`} onClick={onDuplicate}>
            Duplicate
          </button>
          <button type="button" class="btn btn--quiet btn--danger" aria-label={`Remove ${title}`} onClick={onRemove}>
            Remove
          </button>
        </>
      }
    >
      <EditorFields title="What happens">
        <div class="field-grid">
          <TextField field="name" label="Name" help={HELP.shockName} value={shock.name} required onInput={(name) => patch({ name })} />
          <MonthField
            field="startDate"
            label="Start month"
            help={HELP.shockStartDate}
            value={shock.startDate}
            placeholder="Simulation start"
            onChange={(startDate) => patch({ startDate })}
          />
        </div>
      </EditorFields>
      <EditorFields title="Effects">
        <PathProblems field="effects" />
        <ol class="shock-effects">
          {shock.effects.map((effect, j) => (
            <At key={effect.id} sub={`effects.${j}`}>
              <EffectFields
                effect={effect}
                index={j}
                names={names}
                onChange={(next) => patch({ effects: shock.effects.map((existing, k) => (k === j ? next : existing)) })}
                onRemove={() => patch({ effects: shock.effects.filter((_, k) => k !== j) })}
              />
            </At>
          ))}
        </ol>
        <p>
          <button type="button" class="btn" onClick={() => patch({ effects: [...shock.effects, emptyEffect()] })}>
            Add effect
          </button>
        </p>
      </EditorFields>
    </EditorCard>
  );
}

interface ShockListProps {
  shocks: ShockModel[];
  /** The plan's entry names, for the effects that list them. */
  names: EntryNames;
  onChange: (shocks: ShockModel[]) => void;
}

/** The plan's shocks, each at `shocks.<i>` in the config document. */
export function ShockList({ shocks, names, onChange }: ShockListProps) {
  const cards = useEditorCards(shocks);
  return (
    <div class="list-block">
      <div class="list-block__head">
        <h4>Shocks</h4>
        <div class="list-block__actions">
          {cards.toggleAll}
          <button
            type="button"
            class="btn"
            onClick={() => {
              const added = { ...emptyShock(), effects: [emptyEffect()] };
              cards.openNew(added.id);
              onChange([...shocks, added]);
            }}
          >
            Add shock
          </button>
        </div>
      </div>
      {shocks.length === 0 ? (
        <p class="empty">
          No shocks yet. Add one to ask every scenario what happens if, say, your pay stops for six months, a big
          bill arrives, or the markets fall, and which guardrails break.
        </p>
      ) : (
        <ul class="row-list">
          {shocks.map((shock, index) => (
            <At key={shock.id} path={`shocks.${index}`}>
              <ShockCard
                {...cards.cardProps(shock.id)}
                shock={shock}
                names={names}
                index={index}
                onChange={(next) => onChange(shocks.map((existing, i) => (i === index ? next : existing)))}
                onRemove={() => onChange(shocks.filter((_, i) => i !== index))}
                onDuplicate={() => {
                  const duplicate = cloneShock(shock);
                  cards.openNew(duplicate.id);
                  onChange([...shocks.slice(0, index + 1), duplicate, ...shocks.slice(index + 1)]);
                }}
              />
            </At>
          ))}
        </ul>
      )}
    </div>
  );
}
