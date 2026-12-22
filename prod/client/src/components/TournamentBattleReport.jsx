import { trx } from '../i18n/tx.js';
import { useT } from '../i18n/index.jsx';

const TROOP_TYPES = ['infantry', 'archers', 'cavalry', 'catapults'];
const TROOP_ICONS = { infantry: '⚔️', archers: '🏹', cavalry: '🐎', catapults: '🏰' };
const RES_ICONS = { gold: '💰', food: '🍞', wood: '🪵', ore: '⛏️' };
const RES_KEYS = ['gold', 'food', 'wood', 'ore'];

function formatNumber(n) {
  if (n == null) return '—';
  const v = Number(n);
  if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return (Math.round(v * 10) / 10).toString();
}

function nonEmpty(o) {
  return o && Object.values(o).some((v) => (v || 0) > 0);
}

function totalLosses(losses) {
  if (!losses) return 0;
  return TROOP_TYPES.reduce((s, t) => s + (losses[t] || 0), 0);
}

/** Rebuild report from API payload or history row (old rows without `report`). */
export function normalizeTournamentReport(data) {
  if (!data) return null;
  if (data.report) return data.report;
  if (data.kind) return data;

  const won = data.won ?? data.winner === 'me';
  const forfeit = !!data.forfeit || data.kind === 'forfeit';

  if (forfeit) {
    const reason = data.forfeitReason || data.reason;
    let forfeitReasonLabel = data.forfeitReasonLabel;
    if (!forfeitReasonLabel) {
      if (reason === 'timeout') forfeitReasonLabel = trx("таймаут (соперник не ответил за 24 ч)");
      else if (reason === 'reject') forfeitReasonLabel = trx("отказ от боя");
      else forfeitReasonLabel = trx("техническое завершение");
    }
    return {
      kind: 'forfeit',
      won,
      opponent: data.opponent || data.opponentName,
      role: data.role,
      ratingDelta: data.ratingDelta ?? data.myDelta,
      ratingExplain: data.ratingExplain || (won
        ? trx("Тех. победа ({0}). Войска и ресурсы не теряются.", [forfeitReasonLabel])
        : trx("Тех. поражение ({0}). Штраф рейтинга. Войска и ресурсы не теряются.", [forfeitReasonLabel])),
      myPower: data.myPower ?? data.ownPower,
      enemyPower: data.enemyPower ?? data.enemyPowerBattle,
      forfeitReason: reason,
      forfeitReasonLabel,
      rules: data.rules,
    };
  }

  return {
    kind: 'battle',
    won,
    opponent: data.opponent || data.opponentName,
    role: data.role ?? (data.meIsAttacker ? 'attacker' : 'defender'),
    ratingDelta: data.ratingDelta ?? data.myDelta,
    ratingExplain: data.ratingExplain,
    chargeExplain: data.chargeExplain,
    enemyChargeExplain: data.enemyChargeExplain,
    outcomeExplain: data.outcomeExplain,
    myPower: data.myPower ?? data.ownPower ?? (data.meIsAttacker ? data.atkPower : data.defPower),
    enemyPower: data.enemyPower ?? data.enemyPowerBattle ?? (data.meIsAttacker ? data.defPower : data.atkPower),
    myBasePower: data.myBasePower,
    enemyBasePower: data.enemyBasePower,
    powerMul: data.powerMul,
    enemyPowerMul: data.enemyPowerMul,
    enemyUsedCharge: data.enemyUsedCharge,
    enemyUsedPowerCharge: data.enemyUsedPowerCharge,
    atkPower: data.atkPower,
    defPower: data.defPower,
    losses: data.losses ?? data.myLosses,
    enemyLosses: data.enemyLosses,
    loot: data.loot ?? data.myLoot,
    resourceLost: data.resourceLost ?? data.myResourceLost,
    usedCharge: data.usedCharge,
    usedPowerCharge: data.usedPowerCharge,
    chargeKind: data.chargeKind,
    chargesAfter: data.chargesAfter,
    overpowerRule: data.overpowerRule,
    rules: data.rules,
  };
}

function TroopLossBlock({ title, losses }) {
  const { t } = useT();
  if (!nonEmpty(losses)) return null;
  const total = totalLosses(losses);
  return (
    <div className="br-troops-section">
      <div className="br-troops-header">
        {title} {total > 0 && <span className="br-troops-loss-total">−{formatNumber(total)}</span>}
      </div>
      {TROOP_TYPES.map((type) => {
        const v = losses[type] || 0;
        if (v <= 0) return null;
        return (
          <div key={type} className="br-troop-row">
            <div className="br-troop-row__icon"><span>{TROOP_ICONS[type]}</span></div>
            <div className="br-troop-row__info">
              <div className="br-troop-row__name">{t(`tbrx.troop_${type}`)}</div>
            </div>
            <div className="br-troop-row__loss">−{formatNumber(v)}</div>
          </div>
        );
      })}
    </div>
  );
}

function ResourceChips({ title, obj, kind }) {
  if (!nonEmpty(obj)) return null;
  return (
    <div className="tournament-result-dialog__block">
      <div className="tournament-result-dialog__block-title">{title}</div>
      <div className="tournament-result-dialog__row">
        {Object.entries(obj).filter(([, v]) => (v || 0) > 0).map(([k, v]) => (
          <span key={k} className={`tournament-result-dialog__chip tournament-result-dialog__chip--${kind}`}>
            {RES_ICONS[k] || ''} {kind === 'gain' ? '+' : '−'}{formatNumber(v)}
          </span>
        ))}
      </div>
    </div>
  );
}

function RulesBlock({ rules }) {
  const { t } = useT();
  if (!rules) return null;
  return (
    <div className="br-summary tournament-br-rules">
      <div className="br-summary-header">{t('tbrx.rulesTitle')}</div>
      <div className="tournament-br-rules__line">
        {t('tbrx.rulesLosses1')} <b>{Math.round(rules.lossFactor * 100)}%</b> {t('tbrx.rulesLosses2', { pct: rules.lossReductionPct })}
      </div>
      <div className="tournament-br-rules__line">
        {t('tbrx.rulesLoot1')} <b>{Math.round(rules.lootFactor * 100)}%</b> {t('tbrx.rulesLoot2', { pct: rules.lootReductionPct })}
      </div>
      <div className="tournament-br-rules__line">
        {t('tbrx.rulesWin1')} <b>{t('tbrx.rulesWinFormula')}</b>{t('tbrx.rulesWin2', { min: rules.ratingWinMin, max: rules.ratingWinMax })}
      </div>
      <div className="tournament-br-rules__line">
        {t('tbrx.rulesWalkover1')} <b>+{rules.ratingWalkoverWin ?? 2}</b> {t('tbrx.rulesWalkover2')}
      </div>
      <div className="tournament-br-rules__line">
        {t('tbrx.rulesLoss1')} <b>{rules.ratingLoss}</b> {t('tbrx.rulesLoss2')} <b>{rules.ratingForfeit}</b>.
      </div>
      <div className="tournament-br-rules__line">
        {t('tbrx.rulesLimit1')} <b>{rules.maxPairBattlesPerDay}</b> {t('tbrx.rulesLimit2')} <b>{rules.challengeTimeoutHours} {t('tbrx.hoursShort')}</b>.
      </div>
      <div className="tournament-br-rules__line">
        {t('tbrx.rulesAutowin1')} <b>{t('tbrx.rulesAutowin2')}</b> {t('tbrx.rulesAutowin3')}
      </div>
    </div>
  );
}

export default function TournamentBattleReport({ report: rawReport, compact }) {
  const { t } = useT();
  const report = normalizeTournamentReport(rawReport);
  if (!report) return null;

  const won = report.won;
  const isForfeit = report.kind === 'forfeit';
  const myPower = report.myPower ?? 0;
  const enemyPower = report.enemyPower ?? 0;
  const maxPow = Math.max(myPower, enemyPower, 1);
  const atkSafeguard = report.safeguardAttacker || 1.5;
  const defSafeguard = report.safeguardDefender || 1.2;
  const myAutoWin = report.role === 'defender'
    ? myPower > enemyPower * defSafeguard
    : myPower > enemyPower * atkSafeguard;
  const enemyAutoWin = report.role === 'defender'
    ? enemyPower > myPower * atkSafeguard
    : enemyPower > myPower * defSafeguard;
  const pPowPct = Math.round((myPower / maxPow) * 100);
  const ePowPct = Math.round((enemyPower / maxPow) * 100);
  const roleLabel = report.role === 'attacker' ? t('tbrx.roleAttacker') : report.role === 'defender' ? t('tbrx.roleDefender') : null;

  return (
    <div className={`tournament-battle-report${compact ? ' tournament-battle-report--compact' : ''}`}>
      {!compact && (
        <>
          <div className={`tournament-result-dialog__hero${won ? ' tournament-result-dialog__hero--win' : ''}`}>
            {isForfeit
              ? (won ? t('tbrx.heroTechWin') : t('tbrx.heroTechLoss'))
              : (won ? t('tbrx.heroWin') : t('tbrx.heroLoss'))}
          </div>
          {report.opponent && (
            <div className="tournament-result-dialog__meta">
              vs <b>{report.opponent}</b>
              {roleLabel && <span className="tournament-br-role"> · {roleLabel}</span>}
            </div>
          )}
          <div className="tournament-result-dialog__delta">
            {report.ratingDelta >= 0 ? '+' : ''}{report.ratingDelta} {t('tbrx.rating')}
          </div>
        </>
      )}

      {isForfeit && (
        <div className="tournament-br-note tournament-br-note--forfeit">
          <b>{t('tbrx.techOutcome')}</b> {report.forfeitReasonLabel || t('tbrx.noBattle')}.
          {won
            ? ' ' + t('tbrx.techWinNote')
            : ' ' + t('tbrx.techLossNote')}
        </div>
      )}

      {report.ratingExplain && (
        <div className="tournament-br-note">{report.ratingExplain}</div>
      )}

      {(myPower > 0 || enemyPower > 0) && (
        <div className="br-power-section">
          <div className="br-power-header">{t('tbrx.powerHeader')}</div>
          {report.myBasePower > 0 && report.usedCharge && report.powerMul > 1 && (
            <div className="tournament-br-charge">
              {t('tbrx.myBasePower', { base: formatNumber(report.myBasePower) })} <b>{formatNumber(myPower)}</b> (×{report.powerMul})
            </div>
          )}
          {report.enemyBasePower > 0 && report.enemyUsedCharge && report.enemyPowerMul > 1 && (
            <div className="tournament-br-charge tournament-br-charge--enemy">
              {t('tbrx.enemyBasePower', { base: formatNumber(report.enemyBasePower) })} <b>{formatNumber(enemyPower)}</b> (×{report.enemyPowerMul})
            </div>
          )}
          <div className="br-power-row">
            <span className="br-power-label">{t('tbrx.you')}</span>
            <div className="br-power-bar">
              <div className="br-power-fill br-power-fill--player" style={{ width: `${pPowPct}%` }} />
            </div>
            <span className="br-power-val">{formatNumber(myPower)}</span>
          </div>
          <div className="br-power-row">
            <span className="br-power-label">{t('tbrx.enemy')}</span>
            <div className="br-power-bar">
              <div className="br-power-fill br-power-fill--enemy" style={{ width: `${ePowPct}%` }} />
            </div>
            <span className="br-power-val">{formatNumber(enemyPower)}</span>
          </div>
          {myPower > 0 && enemyPower > 0 && (
            <div className="br-power-ratio">
              {t('tbrx.ratio')} <strong>{(myPower / enemyPower).toFixed(2)}×</strong>
              {myAutoWin && (
                <span className="br-power-note">
                  {' '}{t('tbrx.autoWinNote', { threshold: report.role === 'defender' ? `≥${defSafeguard}×` : `≥${atkSafeguard}×` })}
                </span>
              )}
              {enemyAutoWin && (
                <span className="br-power-note">
                  {' '}{t('tbrx.enemyAutoWinNote', { threshold: report.role === 'defender' ? `≥${atkSafeguard}×` : `≥${defSafeguard}×` })}
                </span>
              )}
            </div>
          )}
          {report.atkPower > 0 && report.defPower > 0 && (
            <div className="tournament-br-atkdef">
              {t('tbrx.inBattle', { atk: formatNumber(report.atkPower), def: formatNumber(report.defPower) })}
            </div>
          )}
        </div>
      )}

      {report.chargeExplain && (
        <div className="tournament-br-note tournament-br-note--charge">⚡ {report.chargeExplain}</div>
      )}

      {report.enemyChargeExplain && (
        <div className="tournament-br-note tournament-br-note--charge tournament-br-note--enemy-charge">
          ⚡ {report.enemyChargeExplain}
        </div>
      )}

      {report.usedCharge && report.chargesAfter != null && (
        <div className="tournament-result-dialog__charge">
          {t('tbrx.chargesLeft')} <b>{report.chargesAfter}</b>
        </div>
      )}

      {!isForfeit && report.outcomeExplain && (
        <div className="tournament-br-note">{report.outcomeExplain}</div>
      )}

      {!isForfeit && (
        <>
          <TroopLossBlock title={t('tbrx.yourLosses')} losses={report.losses} />
          <TroopLossBlock title={t('tbrx.enemyLosses')} losses={report.enemyLosses} />
          <div className="tournament-result-dialog__summary">
            <ResourceChips title={t('tbrx.lootGained')} obj={report.loot} kind="gain" />
            <ResourceChips title={t('tbrx.stolenFromYou')} obj={report.resourceLost} kind="loss" />
          </div>
          {!nonEmpty(report.losses) && !nonEmpty(report.loot) && !nonEmpty(report.resourceLost) && (
            <div className="tournament-result-dialog__hint">{t('tbrx.noNotableLosses')}</div>
          )}
        </>
      )}

      <div className="br-summary">
        <div className="br-summary-header">{t('tbrx.summary')}</div>
        <div className="br-summary-row">
          <span>{t('tbrx.result')}</span>
          <strong className={won ? 'br-win' : 'br-lose'}>
            {isForfeit ? (won ? t('tbrx.sumTechWin') : t('tbrx.sumTechLoss')) : (won ? t('tbrx.sumWin') : t('tbrx.sumLoss'))}
          </strong>
        </div>
        <div className="br-summary-row">
          <span>{t('tbrx.rating')}</span>
          <strong>{report.ratingDelta >= 0 ? '+' : ''}{report.ratingDelta}</strong>
        </div>
        {!isForfeit && totalLosses(report.losses) > 0 && (
          <div className="br-summary-row">
            <span>{t('tbrx.yourLosses')}</span>
            <strong>{formatNumber(totalLosses(report.losses))} {t('tbrx.units')}</strong>
          </div>
        )}
        {!isForfeit && nonEmpty(report.loot) && (
          <div className="br-summary-row">
            <span>{t('tbrx.loot')}</span>
            <strong>
              {RES_KEYS.filter((r) => report.loot[r] > 0).map((r) => `${formatNumber(report.loot[r])} ${r}`).join(', ') || '—'}
            </strong>
          </div>
        )}
      </div>

      <RulesBlock rules={report.rules} />
    </div>
  );
}
