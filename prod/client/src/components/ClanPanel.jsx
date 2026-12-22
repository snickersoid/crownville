import { trx } from '../i18n/tx.js';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import * as api from '../api';
import { useT } from '../i18n/index.jsx';
import GameIcon from './GameIcon';
import TonConfirmDialog from './TonConfirmDialog';
import ClanWarPanel from './ClanWarPanel';

/** Sync with server/clan.js */
const CLAN_RENAME_COST = 1;
const CLAN_AVATAR_COST = 1;

function formatNumber(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function timeAgo(ts) {
  if (!ts) return '—';
  const sec = Math.floor(Date.now() / 1000) - ts;
  if (sec < 120) return 'online';
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}

const ROLE_PRIORITY = { leader: 0, r1: 1, r2: 2, treasurer: 2.5, r3: 3, member: 4 };

const BONUS_ICONS = {
  all_production_pct: '📦', food_production_pct: '🍖', wood_production_pct: '🪵',
  ore_production_pct: '⛏️', gold_production_pct: '🪙', all_troops_atk_pct: '⚔️',
  all_troops_def_pct: '🛡️', all_troops_hp_pct: '❤️', infantry_atk_pct: '🗡️',
  infantry_hp_pct: '❤️', archers_atk_pct: '🏹', archers_hp_pct: '❤️',
  cavalry_atk_pct: '🐴', cavalry_hp_pct: '❤️', catapults_atk_pct: '💣',
  catapults_hp_pct: '❤️', building_hp_pct: '🏰', building_def_pct: '🛡️',
  construction_speed_pct: '🔨', research_speed_pct: '🔬', train_speed_pct: '⏱️',
  market_commission_reduce: '💱', warehouse_capacity_pct: '📦', treasury_bonus_pct: '💰',
  battle_loot_pct: '💎', loss_reduction_pct: '🩹', drop_chance_bonus: '🍀',
};

function getBonusIcon(key) { return BONUS_ICONS[key] || '✨'; }

function formatCost(cost) {
  return Object.entries(cost).filter(([,v]) => v > 0).map(([r, v]) => {
    const icons = { gold: '🪙', food: '🍖', wood: '🪵', ore: '⛏️', tons: '💎' };
    const icon = icons[r] || r;
    return `${icon}${r === 'tons' ? v.toFixed(1) : formatNumber(v)}`;
  }).join(' ');
}


export default function ClanPanel({ clanInfo, playerPower, playerTons, playerResources, playerTroops, kingStatus, telegramId, botUsername, inviteCode: inviteCodeProp, onClose, onReload }) {
  const [view, setView] = useState(inviteCodeProp ? 'detail' : (clanInfo?.clan ? 'my' : 'browse'));
  const [showClanWar, setShowClanWar] = useState(false);
  const { t } = useT();

  function getRoleLabel(role) {
    const icons = { leader: '👑', r1: '⭐', r2: '🔹', treasurer: '💰', r3: '🔸', member: '🔘' };
    return `${icons[role] || ''} ${t('clan.role_' + role)}`;
  }
  function getRoleIcon(role) {
    return { leader: '👑', r1: '⭐', r2: '🔹', treasurer: '💰', r3: '🔸', member: '🔘' }[role] || '';
  }
  function getBonusLabel(key) { return t('clan.bonus_' + key); }

  const [clanList, setClanList] = useState([]);
  const [selectedClan, setSelectedClan] = useState(null);
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [joinErrors, setJoinErrors] = useState([]);
  const [canJoin, setCanJoin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [createName, setCreateName] = useState('');
  const [renameName, setRenameName] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [showRequirements, setShowRequirements] = useState(false);
  const [reqs, setReqs] = useState({});
  const [showRoleMenu, setShowRoleMenu] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [showTreasury, setShowTreasury] = useState(false);
  const [treasury, setTreasury] = useState(null);
  const [treasuryLog, setTreasuryLog] = useState([]);
  const [distributeTarget, setDistributeTarget] = useState(null);
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [distributeAmounts, setDistributeAmounts] = useState({});
  const [distributeResult, setDistributeResult] = useState(null);
  const [loanMode, setLoanMode] = useState(false);
  const [treasuryLoans, setTreasuryLoans] = useState([]);
  const [loanRepayPct, setLoanRepayPct] = useState(10);
  const [showDonate, setShowDonate] = useState(false);
  const [donateAmounts, setDonateAmounts] = useState({});
  const [donateConfirmStep, setDonateConfirmStep] = useState(false);
  const [showResearch, setShowResearch] = useState(false);
  const [researchData, setResearchData] = useState(null);
  const [researchTab, setResearchTab] = useState('clan_lab');
  const [joinRequests, setJoinRequests] = useState([]);
  const [showRequests, setShowRequests] = useState(false);
  const [requestProcessing, setRequestProcessing] = useState(null);
  const [requestResult, setRequestResult] = useState(null);
  const avatarInputRef = useRef(null);

  const [membersExpanded, setMembersExpanded] = useState(false);
  const [memberSort, setMemberSort] = useState('power');
  const [showAdmin, setShowAdmin] = useState(false);
  const [editDesc, setEditDesc] = useState(false);
  const [descText, setDescText] = useState('');
  const [inviteCopied, setInviteCopied] = useState(false);
  const [showContributions, setShowContributions] = useState(false);
  const [contributions, setContributions] = useState([]);
  const [contribPeriod, setContribPeriod] = useState('week');
  const [treasuryLogFilter, setTreasuryLogFilter] = useState('all');
  const [treasuryLogSort, setTreasuryLogSort] = useState('date');
  const [showMemberLog, setShowMemberLog] = useState(false);
  const [memberLog, setMemberLog] = useState([]);
  const [tonConfirm, setTonConfirm] = useState(null);

  const [csTournamentRoster, setCsTournamentRoster] = useState(null);
  const [showCsTournament, setShowCsTournament] = useState(false);
  const [csSelected, setCsSelected] = useState([]);
  const [csSubmitting, setCsSubmitting] = useState(false);
  const [csJustSaved, setCsJustSaved] = useState(false);

  const [rallyExpanded, setRallyExpanded] = useState(false);
  const [rallyPool, setRallyPool] = useState(null);
  const [rallyAmounts, setRallyAmounts] = useState({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 });
  const [rallyContribsExpanded, setRallyContribsExpanded] = useState(false);
  const [rallyContributing, setRallyContributing] = useState(false);
  const [rallyError, setRallyError] = useState('');
  const [rallyAttacking, setRallyAttacking] = useState(false);

  const clan = clanInfo?.clan;
  const myRole = clanInfo?.myRole;
  const propMembers = clanInfo?.members || [];
  const [enrichedMembers, setEnrichedMembers] = useState(null);
  const members = enrichedMembers ?? propMembers;
  const clanLevels = clanInfo?.clanLevels || {};
  const clanCreateCost = clanInfo?.clanCreateCost || 10;

  const isLeaderOrR1 = myRole === 'leader' || myRole === 'r1';
  const reigning = kingStatus?.reigningKing;
  const isMyKingClan = reigning?.active && reigning?.clanId && clan && reigning.clanId === clan.id;
  const globalCooldown = kingStatus?.globalCooldown;
  const showRally = clan && kingStatus?.kingEnabled && !isMyKingClan;

  const loadRallyPool = useCallback(() => {
    if (!clan) return;
    api.getSiegePool().then(d => setRallyPool(d)).catch(() => {});
  }, [clan]);

  useEffect(() => { loadRallyPool(); }, [loadRallyPool]);

  // /game/state returns lightweight members without powerRank — fetch full list once.
  useEffect(() => {
    if (!clan?.id) {
      setEnrichedMembers(null);
      return;
    }
    let cancelled = false;
    api.getClanMy()
      .then((d) => {
        if (cancelled) return;
        if (d?.members?.length) setEnrichedMembers(d.members);
        const roster = d?.clan?.csTournamentRoster || null;
        setCsTournamentRoster(roster);
        setCsSelected(roster?.memberIds ? roster.memberIds.map(String) : []);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [clan?.id]);

  useEffect(() => {
    if (!clan) return;
    const iv = setInterval(loadRallyPool, 30_000);
    return () => clearInterval(iv);
  }, [clan, loadRallyPool]);

  // Same mapping as KingPanel: surface the army-cap freeze with a clear,
  // localized message instead of leaking the raw error code.
  const formatRallyError = (err) => {
    if (!err) return '';
    if (err === 'army_cap_enforced') return t('armyCap.contributeLocked');
    return err;
  };

  const handleRallyContribute = async () => {
    setRallyContributing(true);
    setRallyError('');
    try {
      const res = await api.contributeSiegePool(telegramId, rallyAmounts);
      if (res.error) { setRallyError(formatRallyError(res.error)); }
      else { setRallyPool(res.pool); setRallyAmounts({ infantry: 0, archers: 0, cavalry: 0, catapults: 0 }); }
    } catch (e) {
      // apiRequest throws e.message = raw error code for non-2xx; route it
      // through the localizer so "army_cap_enforced" doesn't leak verbatim.
      setRallyError(formatRallyError(e.message));
    }
    setRallyContributing(false);
  };

  const handleRallyWithdraw = async () => {
    setRallyError('');
    try {
      const res = await api.withdrawSiegePool(telegramId);
      if (res.error) { setRallyError(formatRallyError(res.error)); }
      else { setRallyPool(res.pool); if (onReload) onReload(); }
    } catch (e) { setRallyError(formatRallyError(e.message)); }
  };

  const handleRallySiegeAttack = async () => {
    setRallyAttacking(true);
    setRallyError('');
    try {
      const res = await api.startSiegeAttack(telegramId);
      if (res.error) { setRallyError(res.error); setRallyAttacking(false); return; }
      setRallyAttacking(false);
      loadRallyPool();
    } catch (e) { setRallyError(e.message); setRallyAttacking(false); }
  };

  const prevClanIdRef = useRef(null);
  const formActiveRef = useRef(false);

  const inviteHandledRef = useRef(false);

  useEffect(() => {
    if (inviteCodeProp && !inviteHandledRef.current) {
      inviteHandledRef.current = true;
      (async () => {
        setLoading(true);
        try {
          const data = await api.getClanByInvite(inviteCodeProp);
          setSelectedClan(data.clan);
          setSelectedMembers(data.members || []);
          setCanJoin(data.canJoin);
          setJoinErrors(data.joinErrors || []);
          setView('detail');
        } catch (e) {
          setError(e.message);
          if (clan) setView('my');
          else setView('browse');
        } finally {
          setLoading(false);
        }
      })();
      return;
    }

    if (clan) {
      const clanChanged = prevClanIdRef.current !== clan.id;
      prevClanIdRef.current = clan.id;
      if (view !== 'my' && view !== 'detail') setView('my');
      if (clanChanged && !formActiveRef.current) {
        setReqs(clan.requirements || {});
        setDescText(clan.description || '');
      }
      return;
    }
    prevClanIdRef.current = null;
  }, [clan]);

  const loadClanList = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getClanList();
      setClanList(data.clans || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadClanInfo = useCallback(async (clanId) => {
    setLoading(true);
    try {
      const data = await api.getClanInfo(clanId);
      setSelectedClan(data.clan);
      setSelectedMembers(data.members || []);
      setCanJoin(data.canJoin);
      setJoinErrors(data.joinErrors || []);
      setView('detail');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (view === 'browse') loadClanList();
  }, [view, loadClanList]);

  const doAction = async (fn) => {
    setError(null);
    setLoading(true);
    try {
      await fn();
      onReload();
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const loadTreasury = useCallback(async () => {
    try {
      const data = await api.getClanTreasury();
      setTreasury(data.treasury);
      setTreasuryLog(data.log || []);
      setTreasuryLoans(data.loans || []);
      if (data.loanRepayPct) setLoanRepayPct(data.loanRepayPct);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const loadTreasuryLog = useCallback(async (type, sort) => {
    try {
      const data = await api.getClanTreasuryLog(type, sort);
      setTreasuryLog(data.log || []);
    } catch {}
  }, []);

  const loadMemberLog = useCallback(async () => {
    try {
      const data = await api.getClanMemberLog();
      setMemberLog(data.log || []);
    } catch {}
  }, []);

  const loadContributions = useCallback(async () => {
    try {
      const data = await api.getClanContributions();
      setContributions(data.contributions || []);
    } catch {}
  }, []);

  const handleDistribute = () => doAction(async () => {
    if (!distributeTarget) return;
    const requested = { ...distributeAmounts };
    const asLoan = myRole === 'treasurer' || loanMode;
    const resp = await api.distributeClanTreasury(distributeTarget, distributeAmounts, asLoan);
    const actual = resp?.distributed || {};
    const wasCut = Object.entries(requested).some(([r, v]) => v > 0 && (actual[r] || 0) < v);
    const targetMem = members.find(m => String(m.id) === String(distributeTarget));
    const targetName = targetMem?.displayName || targetMem?.username || distributeTarget;
    setDistributeResult({ actual, requested, wasCut, targetName, loan: !!resp?.loan, ts: Date.now() });
    if (resp?.loan) loadTreasury();
    setDistributeTarget(null);
    setDistributeAmounts({});
    await loadTreasury();
  });

  const handleDonateClick = () => {
    if ((donateAmounts.tons || 0) > 0 && !donateConfirmStep) {
      setDonateConfirmStep(true);
      return;
    }
    doAction(async () => {
      await api.donateToClan(donateAmounts);
      setShowDonate(false);
      setDonateAmounts({});
      setDonateConfirmStep(false);
      await loadTreasury();
    });
  };

  const loadResearch = useCallback(async () => {
    try {
      const data = await api.getClanResearch();
      setResearchData(data);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const handleResearch = (researchId) => doAction(async () => {
    await api.doClanResearch(researchId);
    await loadResearch();
  });

  const handleCreate = () => doAction(async () => {
    await api.createClan(createName);
    setCreateName('');
    setView('my');
  });

  const handleJoin = (clanId) => doAction(async () => {
    const result = await api.joinClan(clanId);
    if (result.pending) {
      setError(null);
      alert(t('clan.requestSent'));
      return;
    }
    setView('my');
  });

  const handleLeave = () => doAction(async () => {
    await api.leaveClan();
    setView('browse');
  });

  const handleDissolve = () => doAction(async () => {
    await api.dissolveClan();
    setView('browse');
  });

  const handleKick = (targetId) => doAction(async () => {
    await api.kickClanMember(targetId);
  });

  const handleSetRole = (targetId, role) => doAction(async () => {
    await api.setClanRole(targetId, role);
    setShowRoleMenu(null);
  });

  const handleTransferLeader = (targetId) => doAction(async () => {
    await api.transferClanLeader(targetId);
  });

  const CS_TOURNAMENT_MAX = 5;
  const toggleCsSelect = (id) => {
    const sid = String(id);
    setCsJustSaved(false);
    setCsSelected(prev => {
      if (prev.includes(sid)) return prev.filter(x => x !== sid);
      if (prev.length >= CS_TOURNAMENT_MAX) return prev;
      return [...prev, sid];
    });
  };
  const handleSubmitCsTournament = async () => {
    setError(null);
    setCsSubmitting(true);
    try {
      const res = await api.submitClanCsTournament(csSelected);
      setCsTournamentRoster(res.csTournamentRoster || null);
      setCsJustSaved(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setCsSubmitting(false);
    }
  };

  const handleUpgrade = () => doAction(async () => {
    await api.upgradeClan();
  });

  const handleRename = () => doAction(async () => {
    await api.renameClan(renameName);
    setRenameName('');
    setShowSettings(false);
  });

  const handleAvatarChange = (e) => {
    const file = e.target.files?.[0];
    const input = e.target;
    if (input) input.value = '';
    if (!file || !clan) return;
    setTonConfirm({
      title: '📷',
      desc: file.name,
      cost: CLAN_AVATAR_COST,
      action: () => {
        doAction(async () => {
          await api.changeClanAvatar(clan.id, file);
        });
      },
    });
  };

  const handleSaveRequirements = () => doAction(async () => {
    await api.setClanRequirements(reqs);
    setShowRequirements(false);
  });

  const handleSaveDescription = () => doAction(async () => {
    await api.setClanDescription(descText);
    setEditDesc(false);
  });

  const loadRequests = useCallback(async () => {
    try {
      const data = await api.getClanRequests();
      setJoinRequests(data.requests || []);
    } catch {}
  }, []);

  const handleApproveRequest = async (targetId) => {
    if (requestProcessing) return;
    const req = joinRequests.find(r => r.id === targetId);
    const name = req?.displayName || req?.username || targetId;
    setRequestProcessing(targetId);
    setRequestResult(null);
    try {
      const data = await api.approveClanRequest(targetId);
      setJoinRequests(data.requests || []);
      setRequestResult({ ok: true, action: 'approve', name });
      if (onReload) onReload();
    } catch (e) {
      setRequestResult({ ok: false, action: 'approve', name, error: e.message });
      try { const fresh = await api.getClanRequests(); setJoinRequests(fresh.requests || []); } catch {}
    } finally {
      setRequestProcessing(null);
    }
  };

  const handleRejectRequest = async (targetId) => {
    if (requestProcessing) return;
    const req = joinRequests.find(r => r.id === targetId);
    const name = req?.displayName || req?.username || targetId;
    setRequestProcessing(targetId);
    setRequestResult(null);
    try {
      const data = await api.rejectClanRequest(targetId);
      setJoinRequests(data.requests || []);
      setRequestResult({ ok: true, action: 'reject', name });
    } catch (e) {
      setRequestResult({ ok: false, action: 'reject', name, error: e.message });
    } finally {
      setRequestProcessing(null);
    }
  };

  const handleToggleJoinMode = () => doAction(async () => {
    const newMode = (clan?.joinMode || 'open') === 'open' ? 'request' : 'open';
    await api.setClanJoinMode(newMode);
    if (onReload) onReload();
  });

  const membersWithRank = useMemo(() => {
    const byPower = [...members].sort(
      (a, b) => (b.power || 0) - (a.power || 0)
        || (b.battlesWon || 0) - (a.battlesWon || 0)
        || String(a.id).localeCompare(String(b.id)),
    );
    const rankMap = new Map(byPower.map((m, i) => [m.id, i + 1]));
    return members.map((m) => ({
      ...m,
      powerRank: m.powerRank || rankMap.get(m.id) || 0,
    }));
  }, [members]);

  const sortedMembers = [...membersWithRank].sort((a, b) => {
    if (memberSort === 'role') {
      return (ROLE_PRIORITY[a.role] ?? 4) - (ROLE_PRIORITY[b.role] ?? 4)
        || (a.powerRank || 999) - (b.powerRank || 999);
    }
    return (a.powerRank || 999) - (b.powerRank || 999)
      || (ROLE_PRIORITY[a.role] ?? 4) - (ROLE_PRIORITY[b.role] ?? 4);
  });

  const rankMedal = (rank) => {
    if (rank === 1) return '🥇';
    if (rank === 2) return '🥈';
    if (rank === 3) return '🥉';
    return `#${rank}`;
  };
  const isOfficer = myRole === 'leader' || myRole === 'r1';
  const canDistribute = isOfficer || myRole === 'treasurer';
  const loanOnly = myRole === 'treasurer';
  const canManage = isOfficer || myRole === 'r2';

  return (
    <div className="clan-overlay" onClick={onClose}>
      <div className="clan-panel" onClick={e => e.stopPropagation()}>
        <button className="clan-panel__close" onClick={onClose}>✕</button>

        {error && <div className="clan-panel__error">{error}<button onClick={() => setError(null)}>✕</button></div>}

        {/* ─── MY CLAN VIEW ─── */}
        {view === 'my' && clan && (
          <>
            <div className="clan-panel__header">
              <div className="clan-panel__avatar" onClick={() => isOfficer && avatarInputRef.current?.click()}>
                {clan.avatarUrl ? <img src={clan.avatarUrl} alt="" /> : <span className="clan-panel__avatar-placeholder">🏰</span>}
                {isOfficer && <span className="clan-panel__avatar-edit">📷</span>}
              </div>
              <input ref={avatarInputRef} type="file" accept="image/*" style={{display:'none'}} onChange={handleAvatarChange} />
              <div className="clan-panel__name">{clan.name}</div>
              <div className="clan-panel__meta">
                {t('clan.lvl')} {clan.level} • {clan.memberCount}/{clan.maxMembers} {t('clan.members')}
              </div>
              <div className="clan-panel__role">{getRoleLabel(myRole)}</div>
            </div>

            <div className="clan-panel__war-cta">
              <button
                className="clan-panel__war-btn"
                onClick={() => setShowClanWar(true)}
              >
                ⚔️ {t('clanWar.openBtn') || 'Clan War'}
              </button>
            </div>

            {/* Description */}
            <div className="clan-panel__description-block">
              {editDesc ? (
                <div className="clan-panel__desc-edit">
                  <textarea
                    value={descText}
                    onChange={e => setDescText(e.target.value)}
                    onFocus={() => { formActiveRef.current = true; }}
                    onBlur={() => { formActiveRef.current = false; }}
                    maxLength={200}
                    rows={3}
                    placeholder={t('clan.descPlaceholder') || 'Clan description...'}
                  />
                  <div className="clan-panel__desc-edit-actions">
                    <span className="clan-panel__desc-counter">{descText.length}/200</span>
                    <button className="clan-panel__btn clan-panel__btn--sm" onClick={() => { formActiveRef.current = false; handleSaveDescription(); }}>{t('clan.save')}</button>
                    <button className="clan-panel__btn clan-panel__btn--sm clan-panel__btn--secondary" onClick={() => { formActiveRef.current = false; setEditDesc(false); setDescText(clan.description || ''); }}>{t('clan.cancel')}</button>
                  </div>
                </div>
              ) : (
                <div className="clan-panel__desc-view" onClick={() => { if (isOfficer) { formActiveRef.current = true; setEditDesc(true); } }}>
                  {clan.description
                    ? <span>{clan.description}</span>
                    : <span className="clan-panel__desc-placeholder">{isOfficer ? (t('clan.addDesc') || 'Add clan description...') : ''}</span>
                  }
                  {isOfficer && <span className="clan-panel__desc-edit-icon">✏️</span>}
                </div>
              )}
            </div>

            {/* Treasury summary bar */}
            {clan.treasury && (
              <div className="clan-panel__treasury-bar" onClick={() => { setShowTreasury(true); loadTreasury(); }}>
                <span>💰</span>
                <span>🪙{formatNumber(Math.floor(clan.treasury.gold || 0))}</span>
                <span>🍖{formatNumber(Math.floor(clan.treasury.food || 0))}</span>
                <span>🪵{formatNumber(Math.floor(clan.treasury.wood || 0))}</span>
                <span>⛏️{formatNumber(Math.floor(clan.treasury.ore || 0))}</span>
                <span>💎{(clan.treasury.tons || 0).toFixed(1)}</span>
              </div>
            )}

            {/* Members — collapsible */}
            <div className="clan-panel__section-title clan-panel__section-title--toggle" onClick={() => setMembersExpanded(!membersExpanded)}>
              {t('clan.membersTitle')} ({clan.memberCount})
              <span className={`clan-panel__toggle-arrow ${membersExpanded ? 'expanded' : ''}`}>▾</span>
            </div>
            <div className="clan-panel__member-sort">
              <button
                type="button"
                className={`clan-panel__member-sort-btn ${memberSort === 'power' ? 'active' : ''}`}
                onClick={() => setMemberSort('power')}
              >
                {t('clan.sortByPower')}
              </button>
              <button
                type="button"
                className={`clan-panel__member-sort-btn ${memberSort === 'role' ? 'active' : ''}`}
                onClick={() => setMemberSort('role')}
              >
                {t('clan.sortByRole')}
              </button>
            </div>

            {/* Always show top 5, expand for all */}
            <div className="clan-panel__members">
              {(membersExpanded ? sortedMembers : sortedMembers.slice(0, 5)).map(m => {
                const isOnline = m.lastActiveAt && (Math.floor(Date.now() / 1000) - m.lastActiveAt) < 120;
                const lastSeen = timeAgo(m.lastActiveAt);
                return (
                  <div key={m.id} className="clan-panel__member">
                    {memberSort === 'power' && m.powerRank > 0 && (
                      <div className="clan-panel__member-rank" title={t('clan.powerRank')}>
                        {rankMedal(m.powerRank)}
                      </div>
                    )}
                    <div className="clan-panel__member-avatar">
                      {m.avatarUrl ? <img src={m.avatarUrl} alt="" /> : '👤'}
                      <span className={`clan-panel__online-dot ${isOnline ? 'online' : 'offline'}`} />
                    </div>
                    <div className="clan-panel__member-info">
                      <div className="clan-panel__member-name">
                        {getRoleIcon(m.role)} {m.displayName || m.username || m.id}
                      </div>
                      <div className="clan-panel__member-stats-row">
                        <span title={t('king.power')}>⚡{formatNumber(m.power || 0)}</span>
                        <span title={t('clan.army') || 'Army'}>⚔️{formatNumber(m.totalTroops || 0)}</span>
                        <span title={t('battle.title')}>🏆{m.battlesWon || 0}/{m.battlesTotal || 0}</span>
                        {m.tournamentRating != null && (
                          <span title={t('clan.tournamentRating')}>🏅{m.tournamentRating}</span>
                        )}
                        <span className={`clan-panel__last-seen ${isOnline ? 'is-online' : ''}`}>{lastSeen}</span>
                      </div>
                    </div>
                    {myRole === 'leader' && m.id !== clan.leaderId && (
                      <button className="clan-panel__member-action" onClick={() => setShowRoleMenu(showRoleMenu === m.id ? null : m.id)}>⚙️</button>
                    )}
                    {m.id !== clan.leaderId && (ROLE_PRIORITY[myRole] ?? 4) < (ROLE_PRIORITY[m.role] ?? 4) && (
                      <button className="clan-panel__member-action clan-panel__member-action--kick" onClick={() => setConfirmAction({ type: 'kick', id: m.id, name: m.displayName || m.username || m.id })}>✕</button>
                    )}
                    {showRoleMenu === m.id && (
                      <div className="clan-panel__role-menu">
                        {['r1', 'r2', 'treasurer', 'r3', 'member'].map(r => (
                          <button key={r} className={m.role === r ? 'active' : ''} onClick={() => handleSetRole(m.id, r)}>{getRoleLabel(r)}</button>
                        ))}
                        <button className="clan-panel__role-menu-transfer" onClick={() => setConfirmAction({ type: 'transfer', id: m.id, name: m.displayName || m.username || m.id })}>
                          👑 {t('clan.transferLeader')}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {sortedMembers.length > 5 && !membersExpanded && (
              <button className="clan-panel__show-more" onClick={() => setMembersExpanded(true)}>
                {t('clan.showAll') || 'Show all'} ({sortedMembers.length})
              </button>
            )}

            {/* CS Tournament roster — leader nominates up to 5 representatives */}
            <div className="clan-panel__section-title clan-panel__section-title--toggle" onClick={() => setShowCsTournament(!showCsTournament)}>
              🎮 {t('clan.csTournamentTitle')}
              {csTournamentRoster?.memberIds?.length ? ` (${csTournamentRoster.memberIds.length}/${CS_TOURNAMENT_MAX})` : ''}
              <span className={`clan-panel__toggle-arrow ${showCsTournament ? 'expanded' : ''}`}>▾</span>
            </div>
            {showCsTournament && (
              <div className="clan-panel__cs-tournament">
                <div className="clan-panel__cs-hint">
                  {myRole === 'leader' ? t('clan.csTournamentHint') : t('clan.csTournamentHintMember')}
                </div>
                {myRole === 'leader' ? (
                  <>
                    <div className="clan-panel__cs-list">
                      {sortedMembers.map(m => {
                        const sid = String(m.id);
                        const checked = csSelected.includes(sid);
                        const disabled = !checked && csSelected.length >= CS_TOURNAMENT_MAX;
                        return (
                          <label key={sid} className={`clan-panel__cs-row ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => toggleCsSelect(sid)}
                            />
                            <span className="clan-panel__cs-name">{getRoleIcon(m.role)} {m.displayName || m.username || m.id}</span>
                            <span className="clan-panel__cs-power">⚡{formatNumber(m.power || 0)}</span>
                          </label>
                        );
                      })}
                    </div>
                    <div className="clan-panel__cs-actions">
                      <span className="clan-panel__cs-count">{csSelected.length}/{CS_TOURNAMENT_MAX}</span>
                      <button
                        className="clan-panel__btn clan-panel__btn--research"
                        disabled={csSubmitting || csSelected.length === 0}
                        onClick={handleSubmitCsTournament}
                      >
                        {csSubmitting ? '…' : `🏆 ${t('clan.csTournamentSend')}`}
                      </button>
                    </div>
                    {csJustSaved && <div className="clan-panel__cs-saved">✅ {t('clan.csTournamentSaved')}</div>}
                  </>
                ) : (
                  <div className="clan-panel__cs-list">
                    {(csTournamentRoster?.memberIds || []).length === 0 && (
                      <div className="clan-panel__cs-empty">{t('clan.csTournamentEmpty')}</div>
                    )}
                    {(csTournamentRoster?.memberIds || []).map(id => {
                      const m = members.find(x => String(x.id) === String(id));
                      return (
                        <div key={id} className="clan-panel__cs-row checked">
                          <span className="clan-panel__cs-name">🏆 {m ? (m.displayName || m.username || m.id) : id}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Action buttons */}
            <div className="clan-panel__actions">
              <button className="clan-panel__btn clan-panel__btn--treasury" onClick={() => { setShowTreasury(true); loadTreasury(); }}>
                💰 {t('clan.openTreasury')}
              </button>
              <button className="clan-panel__btn" onClick={() => { setShowContributions(true); loadContributions(); }}>
                📊 {t('clan.contributions') || 'Contributions'}
              </button>
              <button className="clan-panel__btn" onClick={() => { setShowMemberLog(true); loadMemberLog(); }}>
                📋 {t('clan.memberLog') || 'Member Log'}
              </button>
              <button className="clan-panel__btn" onClick={() => setShowDonate(true)}>
                🎁 {t('clan.donateTreasury')}
              </button>
              <button className="clan-panel__btn clan-panel__btn--research" onClick={() => { setShowResearch(true); loadResearch(); }}>
                🔬 {t('clan.clanResearch')}
              </button>
            </div>

            {/* Prominent banner when player has troops in siege pool */}
            {(() => {
              const myContrib = rallyPool?.contributors?.find(c => String(c.telegramId) === String(telegramId));
              if (!myContrib || myContrib.totalTroops <= 0) return null;
              return (
                <div style={{
                  padding: '10px 14px', margin: '8px 0', borderRadius: 10,
                  background: 'linear-gradient(135deg, rgba(251,191,36,0.15), rgba(251,191,36,0.05))',
                  border: '1px solid rgba(251,191,36,0.35)',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
                }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24' }}>
                      🪖 {t('clan.troopsInPool') || 'Your troops in siege pool'}
                    </div>
                    <div style={{ fontSize: 12, color: '#ccc', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {Object.entries(myContrib.troops || {}).filter(([,v]) => v > 0).map(([type, count]) => (
                        <span key={type} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}><GameIcon icon={`/uploads/icon_troop_${type}.png`} size={16} /> {formatNumber(count)}</span>
                      ))}
                      {' '}= <b>{formatNumber(myContrib.totalTroops)}</b>
                    </div>
                  </div>
                  <button
                    onClick={handleRallyWithdraw}
                    style={{
                      padding: '8px 16px', borderRadius: 8, border: '1px solid rgba(251,191,36,0.4)',
                      background: 'linear-gradient(135deg, #92400e, #b45309)',
                      color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap',
                    }}
                  >↩ {t('clan.rallyWithdraw') || 'Return'}</button>
                </div>
              );
            })()}

            {/* Rally — Clan siege pool for King battle */}
            {showRally && (
              <div className="clan-panel__rally-section">
                <div className="clan-panel__section-title clan-panel__section-title--toggle" onClick={() => { setRallyExpanded(!rallyExpanded); if (!rallyExpanded) loadRallyPool(); }}>
                  ⚔️ {t('clan.rallyTitle') || 'Rally vs King'}
                  {rallyPool && rallyPool.totalCount > 0 && <span style={{ marginLeft: 6, fontSize: 11, color: '#fbbf24' }}>🪖 {formatNumber(rallyPool.totalCount)}</span>}
                  <span className={`clan-panel__toggle-arrow ${rallyExpanded ? 'expanded' : ''}`}>▾</span>
                </div>

                {rallyExpanded && (
                  <div className="clan-panel__rally-body">
                    {/* Power comparison bar */}
                    {rallyPool && (
                      <div className="clan-panel__rally-power">
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                          <span style={{ color: '#7cb3ff' }}>🏰 {t('clan.rallyPoolPower') || 'Pool'}: {formatNumber(rallyPool.poolPower || 0)}</span>
                          <span style={{ color: '#daa520' }}>👑 {t('clan.rallyKingPower') || 'King'}: {formatNumber(kingStatus?.armyPower || 0)}</span>
                        </div>
                        <div style={{ width: '100%', height: 6, background: 'rgba(255,255,255,0.08)', borderRadius: 3, overflow: 'hidden' }}>
                          <div style={{
                            width: `${Math.min(100, (kingStatus?.armyPower || 0) > 0 ? ((rallyPool.poolPower || 0) / (kingStatus.armyPower || 1)) * 100 : 0)}%`,
                            height: '100%',
                            background: (rallyPool.poolPower || 0) >= (kingStatus?.armyPower || 0) ? '#4caf50' : (rallyPool.poolPower || 0) >= (kingStatus?.armyPower || 0) * 0.7 ? '#ff9800' : '#f44336',
                            borderRadius: 3, transition: 'width 0.5s',
                          }} />
                        </div>
                        <div style={{ textAlign: 'center', fontSize: 11, marginTop: 2, color: (rallyPool.poolPower || 0) >= (kingStatus?.armyPower || 0) ? '#4caf50' : '#ff9800' }}>
                          {(rallyPool.poolPower || 0) >= (kingStatus?.armyPower || 0)
                            ? `✅ ${t('clan.rallyReady') || 'Ready to siege!'}`
                            : `${Math.round(((rallyPool.poolPower || 0) / Math.max(1, kingStatus?.armyPower || 0)) * 100)}% — ${t('clan.rallyNeedMore') || 'need more troops'}`
                          }
                        </div>
                      </div>
                    )}

                    {/* Contributors list */}
                    {rallyPool && rallyPool.contributors && rallyPool.contributors.length > 0 && (
                      <div className="clan-panel__rally-contributors">
                        <div style={{ fontSize: 12, color: '#aaa', marginBottom: 4 }}>👥 {t('clan.rallyContributors') || 'Contributors'} ({rallyPool.contributorCount})</div>
                        {(rallyContribsExpanded ? rallyPool.contributors : rallyPool.contributors.slice(0, 10)).map((c, i) => (
                          <div key={c.telegramId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#ccc', padding: '2px 0' }}>
                            <span>{i + 1}. {c.playerName}</span>
                            <span style={{ color: '#fbbf24' }}>{formatNumber(c.totalTroops)} 🪖</span>
                          </div>
                        ))}
                        {rallyPool.contributors.length > 10 && !rallyContribsExpanded && (
                          <button onClick={() => setRallyContribsExpanded(true)} style={{ marginTop: 4, background: 'none', border: 'none', color: '#7cb3ff', fontSize: 12, cursor: 'pointer', padding: '4px 0' }}>
                            {t('clan.showAll') || 'Show all'} ({rallyPool.contributors.length})
                          </button>
                        )}
                        {rallyContribsExpanded && rallyPool.contributors.length > 10 && (
                          <button onClick={() => setRallyContribsExpanded(false)} style={{ marginTop: 4, background: 'none', border: 'none', color: '#7cb3ff', fontSize: 12, cursor: 'pointer', padding: '4px 0' }}>
                            {t('clan.showLess') || 'Show less'}
                          </button>
                        )}
                      </div>
                    )}

                    {/* My contribution */}
                    {(() => {
                      const myContrib = rallyPool?.contributors?.find(c => String(c.telegramId) === String(telegramId));
                      if (!myContrib) return null;
                      return (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', margin: '6px 0', borderRadius: 8, background: 'rgba(251,191,36,0.1)', border: '1px solid rgba(251,191,36,0.2)' }}>
                          <span style={{ fontSize: 12, color: '#fbbf24' }}>🪖 {t('clan.rallyYourTroops') || 'Your troops'}: {formatNumber(myContrib.totalTroops)}</span>
                          <button className="clan-panel__btn clan-panel__btn--sm" onClick={handleRallyWithdraw}>↩ {t('clan.rallyWithdraw') || 'Withdraw'}</button>
                        </div>
                      );
                    })()}

                    {/* Send troops form */}
                    <div className="clan-panel__rally-form">
                      <div style={{ fontSize: 13, fontWeight: 700, color: '#ddd', marginBottom: 6 }}>🪖 {t('clan.rallySendTroops') || 'Send troops to pool'}</div>
                      {['infantry', 'archers', 'cavalry', 'catapults'].map(type => {
                        const available = playerTroops?.[type] || 0;
                        return (
                          <div key={type} className="clan-panel__rally-troop-row">
                            <span style={{ width: 22, textAlign: 'center' }}><GameIcon icon={`/uploads/icon_troop_${type}.png`} size={18} /></span>
                            <span style={{ flex: 1, fontSize: 12, color: '#ccc' }}>{t('troops.' + type) || type}</span>
                            <span style={{ fontSize: 11, color: '#888', marginRight: 4 }}>({available})</span>
                            <input
                              type="number" inputMode="numeric"
                              className="clan-panel__rally-input"
                              value={rallyAmounts[type] || ''}
                              min={0} max={available}
                              onFocus={e => e.target.select()}
                              onChange={e => {
                                const v = Math.min(Math.max(0, parseInt(e.target.value) || 0), available);
                                setRallyAmounts(prev => ({ ...prev, [type]: v }));
                              }}
                              placeholder="0"
                            />
                            <button className="clan-panel__btn clan-panel__btn--sm" onClick={() => setRallyAmounts(prev => ({ ...prev, [type]: available }))}>MAX</button>
                          </div>
                        );
                      })}
                      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        {[25, 50, 75, 100].map(pct => (
                          <button key={pct} className="clan-panel__btn clan-panel__btn--sm" style={{ flex: 1 }} onClick={() => {
                            const next = {};
                            for (const t of ['infantry', 'archers', 'cavalry', 'catapults']) next[t] = Math.floor((playerTroops?.[t] || 0) * pct / 100);
                            setRallyAmounts(next);
                          }}>{pct}%</button>
                        ))}
                      </div>
                    </div>

                    {rallyError && <div style={{ color: '#f44336', fontSize: 12, textAlign: 'center', marginTop: 6 }}>{rallyError}</div>}

                    {/* Contribute button */}
                    {(() => {
                      const sendTotal = ['infantry', 'archers', 'cavalry', 'catapults'].reduce((s, k) => s + (rallyAmounts[k] || 0), 0);
                      if (sendTotal <= 0) return null;
                      return (
                        <button className="clan-panel__btn clan-panel__btn--treasury" style={{ width: '100%', marginTop: 8 }} onClick={handleRallyContribute} disabled={rallyContributing}>
                          {rallyContributing ? '⏳...' : `🪖 ${t('clan.rallyContribute') || 'Send'} ${formatNumber(sendTotal)} ${t('clan.rallyTroops') || 'troops'}`}
                        </button>
                      );
                    })()}

                    {/* Launch siege — leaders only */}
                    {isLeaderOrR1 && rallyPool && rallyPool.totalCount >= 1000 && !kingStatus?.battleInProgress && !(kingStatus?.attackDisabled) && !(reigning?.shieldActive) && !globalCooldown && (
                      <button
                        className="clan-panel__btn"
                        style={{ width: '100%', marginTop: 8, background: 'linear-gradient(135deg, #b71c1c, #e53935)', border: '1px solid rgba(244,67,54,0.4)', fontWeight: 700, fontSize: 14 }}
                        onClick={handleRallySiegeAttack}
                        disabled={rallyAttacking}
                      >
                        {rallyAttacking ? '⏳...' : `⚔️ ${t('clan.rallyLaunchSiege') || 'Launch Siege'} (${formatNumber(rallyPool.totalCount)})`}
                      </button>
                    )}

                    {/* Siege queue */}
                    {rallyPool?.siegeQueue && rallyPool.siegeQueue.length > 0 && (
                      <div style={{ margin: '8px 0', padding: '6px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                        <div style={{ fontSize: 12, color: '#aaa', marginBottom: 4 }}>📋 {t('clan.rallySiegeQueue') || 'Siege Queue (by clan power)'}</div>
                        {rallyPool.siegeQueue.map((e, i) => (
                          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: i === 0 ? '#4caf50' : '#ccc', padding: '1px 0' }}>
                            <span>{i + 1}. {e.clanName}</span>
                            <span>⚡{formatNumber(e.power)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Hints */}
                    {globalCooldown && (
                      <div style={{ fontSize: 11, color: '#ff9800', textAlign: 'center', marginTop: 6 }}>
                        ⏳ {t('clan.rallyGlobalCooldown') || 'Cooldown after last siege'} ({Math.floor(globalCooldown.remainingSec / 3600)}h {Math.floor((globalCooldown.remainingSec % 3600) / 60)}m)
                      </div>
                    )}
                    {isLeaderOrR1 && rallyPool && rallyPool.totalCount < 1000 && (
                      <div style={{ fontSize: 11, color: '#ff9800', textAlign: 'center', marginTop: 6 }}>
                        ⚠️ {t('clan.rallyMinTroops') || 'Need at least 1,000 troops to launch siege'}
                      </div>
                    )}
                    {!isLeaderOrR1 && rallyPool && rallyPool.totalCount >= 1000 && (
                      <div style={{ fontSize: 11, color: '#888', textAlign: 'center', marginTop: 6 }}>
                        👑 {t('clan.rallyLeaderOnly') || 'Only Leader or R1 can launch the siege'}
                      </div>
                    )}
                    {reigning?.shieldActive && (
                      <div style={{ fontSize: 11, color: '#7cb3ff', textAlign: 'center', marginTop: 6 }}>
                        🛡️ {t('clan.rallyShieldActive') || 'King has active shield. Contribute troops while waiting!'}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Clan bonuses summary */}
            {clanInfo?.clanBonuses && Object.keys(clanInfo.clanBonuses).length > 0 && (
              <div className="clan-panel__bonuses-summary">
                <div className="clan-panel__section-title">{t('clan.clanBonuses')} ({t('clan.lvl')} {clan.level})</div>
                <div className="clan-panel__bonuses-grid">
                  {Object.entries(clanInfo.clanBonuses).filter(([,v]) => v > 0).map(([key, val]) => (
                    <div key={key} className="clan-panel__bonus-item">
                      <span className="clan-panel__bonus-icon">{getBonusIcon(key)}</span>
                      <span className="clan-panel__bonus-text">{getBonusLabel(key)}</span>
                      <span className="clan-panel__bonus-value">+{typeof val === 'number' && val % 1 !== 0 ? val.toFixed(1) : val}{key.includes('pct') || key.includes('bonus') || key.includes('reduce') ? '%' : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Admin section — collapsed */}
            {isOfficer && (
              <>
                <div className="clan-panel__section-title clan-panel__section-title--toggle" onClick={() => setShowAdmin(!showAdmin)}>
                  ⚙️ {t('clan.administration') || 'Administration'}
                  <span className={`clan-panel__toggle-arrow ${showAdmin ? 'expanded' : ''}`}>▾</span>
                </div>
                {showAdmin && (
                  <div className="clan-panel__admin-section">
                    {/* Invite link */}
                    <div className="clan-panel__invite">
                      <span className="clan-panel__invite-label">{t('clan.inviteLink')}</span>
                      <div
                        className={`clan-panel__invite-code ${inviteCopied ? 'clan-panel__invite-code--copied' : ''}`}
                        onClick={async () => {
                          const botName = botUsername || 'crownvillebot';
                          const url = `https://t.me/${botName}?startapp=clan_${clan.inviteCode}`;
                          const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : null;
                          let ok = false;
                          // Try native clipboard first (modern browsers / desktop).
                          try {
                            if (navigator?.clipboard?.writeText) {
                              await navigator.clipboard.writeText(url);
                              ok = true;
                            }
                          } catch { ok = false; }
                          // Fallback: hidden textarea + execCommand (older webviews).
                          if (!ok) {
                            try {
                              const ta = document.createElement('textarea');
                              ta.value = url;
                              ta.setAttribute('readonly', '');
                              ta.style.position = 'fixed';
                              ta.style.top = '-1000px';
                              ta.style.opacity = '0';
                              document.body.appendChild(ta);
                              ta.select();
                              ta.setSelectionRange(0, url.length);
                              ok = document.execCommand && document.execCommand('copy');
                              document.body.removeChild(ta);
                            } catch { ok = false; }
                          }
                          // Last resort: show the link in a TG popup so the user can long-press to copy.
                          if (!ok) {
                            try { tg?.showAlert?.(url); } catch {}
                          }
                          if (ok) {
                            try { tg?.HapticFeedback?.notificationOccurred?.('success'); } catch {}
                            setInviteCopied(true);
                            setTimeout(() => setInviteCopied(false), 1800);
                          }
                        }}
                      >
                        clan_{clan.inviteCode} {inviteCopied ? '✓' : '📋'}
                      </div>
                      <button
                        type="button"
                        className="clan-panel__invite-share"
                        onClick={() => {
                          const botName = botUsername || 'crownvillebot';
                          const url = `https://t.me/${botName}?startapp=clan_${clan.inviteCode}`;
                          const text = t('clan.shareText') || `Join my clan in Crownville 👑`;
                          const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
                          const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : null;
                          if (tg?.openTelegramLink) {
                            try { tg.openTelegramLink(shareUrl); return; } catch {}
                          }
                          window.open(shareUrl, '_blank');
                        }}
                      >
                        {t('clan.shareInvite') || trx("Поделиться")}
                      </button>
                    </div>

                    {/* Join mode */}
                    <div className="clan-panel__join-mode">
                      <div className="clan-panel__join-mode-row">
                        <span>{t('clan.joinModeLabel')}</span>
                        <button className="clan-panel__join-mode-toggle" onClick={handleToggleJoinMode}>
                          {(clan.joinMode || 'open') === 'open' ? `🔓 ${t('clan.joinModeOpen')}` : `📋 ${t('clan.joinModeRequest')}`}
                        </button>
                      </div>
                    </div>

                    {/* Join requests */}
                    {(clan.pendingRequests > 0 || joinRequests.length > 0) && (
                      <button className="clan-panel__requests-btn" onClick={() => { setShowRequests(!showRequests); if (!showRequests) loadRequests(); }}>
                        📋 {t('clan.viewRequests')} {clan.pendingRequests > 0 && <span className="clan-panel__requests-badge">{clan.pendingRequests}</span>}
                      </button>
                    )}
                    {showRequests && (
                      <div className="clan-panel__requests-list">
                        {requestResult && (
                          <div className={`clan-panel__request-result ${requestResult.ok ? 'clan-panel__request-result--ok' : 'clan-panel__request-result--err'}`}>
                            {requestResult.ok
                              ? (requestResult.action === 'approve'
                                ? `✅ ${requestResult.name} ${t('clan.requestApproved') || trx("принят в клан")}`
                                : `❌ ${t('clan.requestRejected') || trx("Заявка")} ${requestResult.name} ${t('clan.rejected') || trx("отклонена")}`)
                              : `⚠️ ${requestResult.name}: ${requestResult.error}`}
                            <button onClick={() => setRequestResult(null)}>✕</button>
                          </div>
                        )}
                        {joinRequests.length === 0 && !requestResult && <div className="clan-panel__empty">{t('clan.noRequests')}</div>}
                        {joinRequests.map(r => (
                          <div key={r.id} className={`clan-panel__request-item${requestProcessing === r.id ? ' clan-panel__request-item--processing' : ''}`}>
                            <div className="clan-panel__request-info">
                              <div className="clan-panel__request-name">{r.displayName || r.username}</div>
                              <div className="clan-panel__request-stats">⚡ {formatNumber(r.power)} • 🏛️ {r.thLevel}</div>
                            </div>
                            <button className="clan-panel__request-approve" disabled={!!requestProcessing} onClick={() => handleApproveRequest(r.id)}>✓</button>
                            <button className="clan-panel__request-reject" disabled={!!requestProcessing} onClick={() => handleRejectRequest(r.id)}>✕</button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Settings */}
                    <div className="clan-panel__actions">
                      <button className="clan-panel__btn clan-panel__btn--settings" onClick={() => { formActiveRef.current = true; setShowSettings(true); }}>⚙️ {t('clan.settings')}</button>
                      {myRole === 'leader' && clan.level < 5 && (
                        <button
                          className="clan-panel__btn clan-panel__btn--upgrade"
                          onClick={() => {
                            const cost = clanLevels[clan.level + 1]?.upgradeCost;
                            if (typeof cost === 'number' && cost > 0) {
                              setTonConfirm({
                                title: t('clan.upgrade'),
                                desc: `${t('clan.lvl')} ${clan.level + 1}`,
                                cost,
                                action: () => handleUpgrade(),
                              });
                            } else {
                              handleUpgrade();
                            }
                          }}
                        >
                          ⬆ {t('clan.upgrade')} ({t('clan.lvl')} {clan.level + 1}) — {clanLevels[clan.level + 1]?.upgradeCost || '?'} GRAM
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Leave/dissolve/transfer */}
            <div className="clan-panel__actions" style={{marginTop: 8}}>
              {myRole !== 'leader' && (
                <button className="clan-panel__btn clan-panel__btn--danger" onClick={() => setConfirmAction({ type: 'leave' })}>{t('clan.leaveClan')}</button>
              )}
              {myRole === 'leader' && clan.memberCount > 1 && (
                <button className="clan-panel__btn clan-panel__btn--warning" onClick={() => setConfirmAction({ type: 'pick-transfer' })}>
                  👑 {t('clan.transferLeader') || 'Transfer leadership'}
                </button>
              )}
              {myRole === 'leader' && clan.memberCount <= 1 && (
                <button className="clan-panel__btn clan-panel__btn--danger" onClick={() => setConfirmAction({ type: 'dissolve' })}>{t('clan.dissolveClan')}</button>
              )}
            </div>
          </>
        )}

        {/* ─── MEMBER LOG MODAL ─── */}
        {showMemberLog && (
          <div className="clan-panel__modal" onClick={() => setShowMemberLog(false)}>
            <div className="clan-panel__modal-content clan-panel__modal-content--wide" onClick={e => e.stopPropagation()}>
              <button className="clan-panel__close" onClick={() => setShowMemberLog(false)}>✕</button>
              <div className="clan-panel__modal-title">📋 {t('clan.memberLog') || 'Member Log'}</div>
              <div className="clan-treasury__log" style={{ maxHeight: 400 }}>
                {memberLog.length === 0 && <div className="clan-panel__empty">{t('clan.noHistory') || 'No history yet'}</div>}
                {memberLog.map((entry, i) => {
                  const actionIcon = entry.action === 'join' ? '📥' : entry.action === 'leave' ? '📤' : entry.action === 'kick' ? '🚫' : entry.action === 'transfer_leader' ? '👑' : '❓';
                  const actionText = entry.action === 'join' ? (t('clan.logJoined') || 'joined')
                    : entry.action === 'leave' ? (t('clan.logLeft') || 'left')
                    : entry.action === 'kick' ? (t('clan.logKicked') || 'kicked')
                    : entry.action === 'transfer_leader' ? (t('clan.logNewLeader') || 'became leader')
                    : entry.action;
                  const byText = entry.byName ? ` (${entry.byName})` : '';
                  const date = new Date(entry.ts * 1000);
                  const timeStr = `${date.getDate().toString().padStart(2,'0')}.${(date.getMonth()+1).toString().padStart(2,'0')} ${date.getHours().toString().padStart(2,'0')}:${date.getMinutes().toString().padStart(2,'0')}`;
                  return (
                    <div key={i} className="clan-treasury__log-entry" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                      <div>
                        <span style={{ marginRight: 6 }}>{actionIcon}</span>
                        <strong>{entry.playerName}</strong> {actionText}{byText}
                      </div>
                      <span style={{ fontSize: 11, color: '#888', whiteSpace: 'nowrap' }}>{timeStr}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ─── CONTRIBUTIONS MODAL ─── */}
        {showContributions && (
          <div className="clan-panel__modal" onClick={() => setShowContributions(false)}>
            <div className="clan-panel__modal-content clan-panel__modal-content--wide" onClick={e => e.stopPropagation()}>
              <button className="clan-panel__close" onClick={() => setShowContributions(false)}>✕</button>
              <div className="clan-panel__modal-title">📊 {t('clan.contributions') || 'Contributions'}</div>

              <div className="clan-contrib__tabs">
                {['day', 'week', 'month', 'all'].map(p => (
                  <button key={p} className={`clan-contrib__tab ${contribPeriod === p ? 'active' : ''}`} onClick={() => setContribPeriod(p)}>
                    {p === 'day' ? '24h' : p === 'week' ? '7d' : p === 'month' ? '30d' : '∞'}
                  </button>
                ))}
              </div>

              <div className="clan-contrib__list">
                {[...contributions].sort((a, b) => {
                  const da = a[contribPeriod] || {};
                  const db_ = b[contribPeriod] || {};
                  const ta = Object.values(da).reduce((s, v) => s + (v || 0), 0);
                  const tb = Object.values(db_).reduce((s, v) => s + (v || 0), 0);
                  return tb - ta;
                }).map(c => {
                  const data = c[contribPeriod] || {};
                  const total = Object.values(data).reduce((s, v) => s + (v || 0), 0);
                  return (
                    <div key={c.id} className="clan-contrib__row">
                      <div className="clan-contrib__name">
                        {getRoleIcon(c.role)} {c.displayName || c.username}
                      </div>
                      <div className="clan-contrib__amounts">
                        {(data.gold || 0) > 0 && <span>🪙{formatNumber(Math.floor(data.gold))}</span>}
                        {(data.food || 0) > 0 && <span>🍖{formatNumber(Math.floor(data.food))}</span>}
                        {(data.wood || 0) > 0 && <span>🪵{formatNumber(Math.floor(data.wood))}</span>}
                        {(data.ore || 0) > 0 && <span>⛏️{formatNumber(Math.floor(data.ore))}</span>}
                        {(data.tons || 0) > 0 && <span>💎{(data.tons).toFixed(1)}</span>}
                        {total === 0 && <span style={{opacity:0.4}}>—</span>}
                      </div>
                    </div>
                  );
                })}
              </div>

              <button className="clan-panel__btn clan-panel__btn--secondary" style={{marginTop: 10}} onClick={() => setShowContributions(false)}>{t('clan.close')}</button>
            </div>
          </div>
        )}

        {/* ─── SETTINGS MODAL ─── */}
        {showSettings && (
          <div className="clan-panel__modal" onClick={() => { formActiveRef.current = false; setShowSettings(false); }}>
            <div className="clan-panel__modal-content" onClick={e => e.stopPropagation()}>
              <button className="clan-panel__close" onClick={() => { formActiveRef.current = false; setShowSettings(false); }}>✕</button>
              <div className="clan-panel__modal-title">{t('clan.clanSettings')}</div>
              <div className="clan-panel__form-group">
                <label>{t('clan.newName')}</label>
                <input value={renameName} onChange={e => setRenameName(e.target.value)} placeholder={clan?.name} maxLength={30} />
                <button
                  className="clan-panel__btn"
                  onClick={() => {
                    if (!renameName.trim() || renameName.trim().length < 2) return;
                    setTonConfirm({
                      title: t('clan.rename'),
                      desc: renameName.trim(),
                      cost: CLAN_RENAME_COST,
                      action: () => handleRename(),
                    });
                  }}
                  disabled={!renameName.trim() || renameName.trim().length < 2}
                >
                  {t('clan.rename')}
                </button>
              </div>
              <button className="clan-panel__btn" onClick={() => { formActiveRef.current = true; setShowRequirements(true); }}>📋 {t('clan.joinReqs')}</button>
              <button className="clan-panel__btn clan-panel__btn--secondary" onClick={() => { formActiveRef.current = false; setShowSettings(false); }}>{t('clan.close')}</button>
            </div>
          </div>
        )}

        {/* ─── REQUIREMENTS MODAL ─── */}
        {showRequirements && (
          <div className="clan-panel__modal" onClick={() => { formActiveRef.current = false; setShowRequirements(false); }}>
            <div className="clan-panel__modal-content" onClick={e => e.stopPropagation()}>
              <button className="clan-panel__close" onClick={() => { formActiveRef.current = false; setShowRequirements(false); }}>✕</button>
              <div className="clan-panel__modal-title">{t('clan.joinReqs')}</div>
              <div className="clan-panel__form-group">
                <label>{t('clan.minPower')}</label>
                <input type="number" inputMode="numeric" value={reqs.minPower || ''} onChange={e => setReqs(r => ({...r, minPower: +e.target.value || 0}))} placeholder={t('clan.noLimit')} />
              </div>
              <div className="clan-panel__form-group">
                <label>{t('clan.minTownhall')}</label>
                <input type="number" inputMode="numeric" min={0} max={5} value={reqs.minTownhall || ''} onChange={e => setReqs(r => ({...r, minTownhall: +e.target.value || 0}))} placeholder={t('clan.noLimit')} />
              </div>
              <div className="clan-panel__form-group">
                <label>{t('clan.minTroops')}</label>
                <input type="number" inputMode="numeric" value={reqs.minTroops || ''} onChange={e => setReqs(r => ({...r, minTroops: +e.target.value || 0}))} placeholder={t('clan.noLimit')} />
              </div>
              <div className="clan-panel__form-group">
                <label>{t('clan.minResources')}</label>
                <input type="number" inputMode="numeric" value={reqs.minResources || ''} onChange={e => setReqs(r => ({...r, minResources: +e.target.value || 0}))} placeholder={t('clan.noLimit')} />
              </div>
              <button className="clan-panel__btn" onClick={() => { formActiveRef.current = false; handleSaveRequirements(); }}>{t('clan.save')}</button>
              <button className="clan-panel__btn clan-panel__btn--secondary" onClick={() => { formActiveRef.current = false; setShowRequirements(false); }}>{t('clan.back')}</button>
            </div>
          </div>
        )}

        {/* ─── BROWSE CLANS ─── */}
        {view === 'browse' && (
          <>
            <div className="clan-panel__header">
              <div className="clan-panel__title">🏰 {t('clan.title')}</div>
              <div className="clan-panel__subtitle">{t('clan.subtitle')}</div>
            </div>

            {/* Create */}
            <div className="clan-panel__create">
              <input
                value={createName}
                onChange={e => setCreateName(e.target.value)}
                placeholder={t('clan.enterName')}
                maxLength={30}
              />
              {(() => {
                const nameOk = createName.trim().length >= 2;
                const balanceOk = playerTons >= clanCreateCost;
                const canCreate = !loading && nameOk && balanceOk;
                let hint = null;
                if (!nameOk && !balanceOk) hint = t('clan.createHintBoth');
                else if (!nameOk) hint = t('clan.createHintName');
                else if (!balanceOk) hint = `${t('clan.createHintBalance')} (need ${clanCreateCost}, have ${playerTons.toFixed(1)})`;
                return (
                  <>
                    <button
                      className={`clan-panel__btn clan-panel__btn--create${!canCreate ? ' clan-panel__btn--disabled' : ''}`}
                      onClick={canCreate ? () => setTonConfirm({
                        title: t('clan.create'),
                        desc: createName.trim(),
                        cost: clanCreateCost,
                        action: () => handleCreate(),
                      }) : undefined}
                    >
                      🏰 {t('clan.create')} ({clanCreateCost} GRAM)
                    </button>
                    {hint && <div className="clan-panel__hint">{hint}</div>}
                  </>
                );
              })()}
            </div>

            {/* List */}
            <div className="clan-panel__section-title">{t('clan.availableClans')} ({clanList.length})</div>
            <div className="clan-panel__list">
              {loading && clanList.length === 0 && <div className="clan-panel__loading">{t('clan.loadingText')}</div>}
              {clanList.length === 0 && !loading && <div className="clan-panel__empty">{t('clan.noClans')}</div>}
              {clanList.map(c => (
                <div key={c.id} className="clan-panel__list-item" onClick={() => loadClanInfo(c.id)}>
                  <div className="clan-panel__list-avatar">
                    {c.avatarUrl ? <img src={c.avatarUrl} alt="" /> : '🏰'}
                  </div>
                  <div className="clan-panel__list-info">
                    <div className="clan-panel__list-name">{c.name}</div>
                    <div className="clan-panel__list-meta">{t('clan.lvl')} {c.level} • {c.memberCount}/{c.maxMembers}</div>
                    {c.stats && <div className="clan-panel__list-stats">⚡ {formatNumber(c.stats.totalPower)}</div>}
                    {c.description && <div className="clan-panel__list-desc">{c.description.slice(0, 60)}{c.description.length > 60 ? '…' : ''}</div>}
                  </div>
                  <span className="clan-panel__list-arrow">›</span>
                </div>
              ))}
            </div>
          </>
        )}

        {/* ─── CLAN DETAIL ─── */}
        {view === 'detail' && selectedClan && (
          <>
            <div className="clan-panel__header">
              <button className="clan-panel__back" onClick={() => setView(clan ? 'my' : 'browse')}>← {t('clan.back')}</button>
              <div className="clan-panel__avatar">
                {selectedClan.avatarUrl ? <img src={selectedClan.avatarUrl} alt="" /> : <span className="clan-panel__avatar-placeholder">🏰</span>}
              </div>
              <div className="clan-panel__name">{selectedClan.name}</div>
              <div className="clan-panel__meta">
                {t('clan.lvl')} {selectedClan.level} • {selectedClan.memberCount}/{selectedClan.maxMembers}
              </div>
              {selectedClan.description && (
                <div className="clan-panel__detail-desc">{selectedClan.description}</div>
              )}
            </div>

            {/* Stats */}
            {selectedClan.stats && (
              <div className="clan-panel__detail-stats">
                <div className="clan-panel__detail-stats-row">
                  <span>⚡ {t('clan.totalPower')}</span>
                  <strong>{formatNumber(selectedClan.stats.totalPower)}</strong>
                </div>
                <div className="clan-panel__detail-stats-row">
                  <span>⚔️ {t('clan.totalBattles')}</span>
                  <strong>{selectedClan.stats.totalBattles}</strong>
                </div>
                <div className="clan-panel__detail-stats-row">
                  <span>🏆 {t('clan.totalWins')}</span>
                  <strong>{selectedClan.stats.totalWins}</strong>
                </div>
              </div>
            )}

            {selectedClan.joinMode === 'request' && (
              <div className="clan-panel__join-mode-badge">📋 {t('clan.joinByRequest')}</div>
            )}

            {/* Requirements */}
            {Object.keys(selectedClan.requirements || {}).length > 0 && (
              <div className="clan-panel__requirements">
                <div className="clan-panel__section-title">{t('clan.joinReqs')}</div>
                {selectedClan.requirements.minPower > 0 && <div>💪 {t('clan.minPowerLabel')} {formatNumber(selectedClan.requirements.minPower)}</div>}
                {selectedClan.requirements.minTownhall > 0 && <div>🏠 {t('clan.minTHLabel')} {t('clan.lvl')} {selectedClan.requirements.minTownhall}</div>}
                {selectedClan.requirements.minTroops > 0 && <div>⚔️ {t('clan.minTroopsLabel')} {formatNumber(selectedClan.requirements.minTroops)}</div>}
                {selectedClan.requirements.minResources > 0 && <div>📦 {t('clan.minResLabel')} {formatNumber(selectedClan.requirements.minResources)}</div>}
              </div>
            )}

            {/* Errors */}
            {joinErrors.length > 0 && (
              <div className="clan-panel__join-errors">
                {joinErrors.filter(e => e !== 'already_in_clan').map((e, i) => <div key={i}>❌ {e}</div>)}
                {joinErrors.includes('already_in_clan') && (
                  <div>ℹ️ {t('clan.alreadyInClan')}</div>
                )}
              </div>
            )}

            {/* Members preview */}
            <div className="clan-panel__section-title">{t('clan.membersTitle')}</div>
            <div className="clan-panel__members">
              {[...selectedMembers].sort((a, b) => (a.powerRank || 999) - (b.powerRank || 999)).map(m => {
                const isOnline = m.lastActiveAt && (Math.floor(Date.now() / 1000) - m.lastActiveAt) < 120;
                return (
                  <div key={m.id} className="clan-panel__member">
                    {m.powerRank > 0 && (
                      <div className="clan-panel__member-rank">{rankMedal(m.powerRank)}</div>
                    )}
                    <div className="clan-panel__member-avatar">
                      {m.avatarUrl ? <img src={m.avatarUrl} alt="" /> : '👤'}
                      <span className={`clan-panel__online-dot ${isOnline ? 'online' : 'offline'}`} />
                    </div>
                    <div className="clan-panel__member-info">
                      <div className="clan-panel__member-name">{getRoleIcon(m.role)} {m.displayName || m.username || m.id}</div>
                      <div className="clan-panel__member-stats-row">
                        <span title={t('king.power')}>⚡{formatNumber(m.power || 0)}</span>
                        <span title={t('clan.army')}>⚔️{formatNumber(m.totalTroops || 0)}</span>
                        {m.tournamentRating != null && (
                          <span title={t('clan.tournamentRating')}>🏅{m.tournamentRating}</span>
                        )}
                        <span className={`clan-panel__last-seen ${isOnline ? 'is-online' : ''}`}>{timeAgo(m.lastActiveAt)}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              className={`clan-panel__btn clan-panel__btn--join ${!canJoin ? 'clan-panel__btn--disabled' : ''}`}
              onClick={() => canJoin && handleJoin(selectedClan.id)}
              disabled={!canJoin || loading}
            >
              {canJoin
                ? (selectedClan.joinMode === 'request' ? '📋 ' + t('clan.sendRequest') : '🤝 ' + t('clan.joinClan'))
                : '🔒 ' + t('clan.reqsNotMet')
              }
            </button>
          </>
        )}

        {/* ─── RESEARCH MODAL ─── */}
        {showResearch && researchData && (
          <div className="clan-panel__modal" onClick={() => setShowResearch(false)}>
            <div className="clan-panel__modal-content clan-panel__modal-content--wide clan-panel__modal-content--research" onClick={e => e.stopPropagation()}>
              <button className="clan-panel__close" onClick={() => setShowResearch(false)}>✕</button>
              <div className="clan-panel__modal-title">🔬 {t('clan.clanResearch')}</div>

              <div className="clan-research__tabs">
                <button className={`clan-research__tab ${researchTab === 'clan_lab' ? 'active' : ''}`} onClick={() => setResearchTab('clan_lab')}>
                  🧪 {t('clan.laboratory')}
                </button>
                <button className={`clan-research__tab ${researchTab === 'clan_forge' ? 'active' : ''}`} onClick={() => setResearchTab('clan_forge')}>
                  ⚒️ {t('clan.forge')}
                </button>
              </div>

              <div className="clan-research__tree">
                {Object.values(researchData.tree)
                  .filter(r => r.branch === researchTab)
                  .map(tech => {
                    const isMax = tech.currentLevel >= tech.maxLevel;
                    const canDo = tech.canResearch && isOfficer;
                    const effectVal = isMax
                      ? tech.effect.values[tech.maxLevel - 1]
                      : tech.currentLevel > 0 ? tech.effect.values[tech.currentLevel - 1] : 0;
                    const nextVal = !isMax ? tech.effect.values[tech.currentLevel] : null;

                    return (
                      <div key={tech.id} className={`clan-research__item ${isMax ? 'clan-research__item--max' : ''} ${canDo ? 'clan-research__item--available' : ''}`}>
                        <div className="clan-research__item-header">
                          <span className="clan-research__item-icon">{tech.icon && tech.icon.startsWith('/') ? <GameIcon icon={tech.icon} size={24} /> : getBonusIcon(tech.effect.type)}</span>
                          <span className="clan-research__item-name">{t('clan.tech_' + tech.id) !== 'clan.tech_' + tech.id ? t('clan.tech_' + tech.id) : tech.name}</span>
                          <span className="clan-research__item-level">{tech.currentLevel}/{tech.maxLevel}</span>
                        </div>
                        <div className="clan-research__item-desc">{t('clan.tech_' + tech.id + '_desc') !== 'clan.tech_' + tech.id + '_desc' ? t('clan.tech_' + tech.id + '_desc') : tech.description}</div>
                        <div className="clan-research__item-effect">
                          {getBonusLabel(tech.effect.type)}: <strong>+{effectVal}{tech.effect.type.includes('reduce') ? '' : '%'}</strong>
                          {nextVal != null && <span className="clan-research__item-next"> → +{nextVal}{tech.effect.type.includes('reduce') ? '' : '%'}</span>}
                          {tech.effect.secondary && (() => {
                            const secVal = tech.currentLevel > 0 ? tech.effect.secondary.values[tech.currentLevel - 1] : 0;
                            const secNext = !isMax ? tech.effect.secondary.values[tech.currentLevel] : null;
                            return (
                              <div>
                                {getBonusLabel(tech.effect.secondary.type)}: <strong>+{secVal}%</strong>
                                {secNext != null && <span className="clan-research__item-next"> → +{secNext}%</span>}
                              </div>
                            );
                          })()}
                        </div>
                        {!isMax && <div className="clan-research__item-cost">{t('clan.cost')} {formatCost(tech.nextCost)}</div>}
                        {tech.requires.length > 0 && tech.currentLevel === 0 && !tech.canResearch && (
                          <div className="clan-research__item-req">{tech.reason}</div>
                        )}
                        {!isMax && isOfficer && (
                          <button
                            className={`clan-panel__btn clan-panel__btn--sm ${canDo ? '' : 'clan-panel__btn--disabled'}`}
                            onClick={canDo ? () => handleResearch(tech.id) : undefined}
                            disabled={!canDo || loading}
                          >
                            {canDo ? '⬆ ' + t('clan.research') : tech.reason || '🔒'}
                          </button>
                        )}
                        {isMax && <div className="clan-research__item-maxed">✅ {t('clan.maxLevel')}</div>}
                      </div>
                    );
                  })}
              </div>

              {researchData.bonuses && Object.keys(researchData.bonuses).length > 0 && (
                <div className="clan-research__total-bonuses">
                  <div className="clan-panel__section-title">{t('clan.totalBonuses')}</div>
                  <div className="clan-panel__bonuses-grid">
                    {Object.entries(researchData.bonuses).filter(([,v]) => v > 0).map(([key, val]) => (
                      <div key={key} className="clan-panel__bonus-item">
                        <span>{getBonusIcon(key)}</span>
                        <span>{getBonusLabel(key)}</span>
                        <span className="clan-panel__bonus-value">+{typeof val === 'number' && val % 1 !== 0 ? val.toFixed(1) : val}{key.includes('pct') || key.includes('bonus') || key.includes('reduce') ? '%' : ''}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button className="clan-panel__btn clan-panel__btn--secondary" style={{marginTop: 10}} onClick={() => setShowResearch(false)}>{t('clan.close')}</button>
            </div>
          </div>
        )}

        {/* ─── TREASURY MODAL ─── */}
        {showTreasury && treasury && (
          <div className="clan-panel__modal" onClick={() => setShowTreasury(false)}>
            <div className="clan-panel__modal-content clan-panel__modal-content--wide" onClick={e => e.stopPropagation()}>
              <button className="clan-panel__close" onClick={() => setShowTreasury(false)}>✕</button>
              <div className="clan-panel__modal-title">💰 {t('clan.treasuryTitle')}</div>
              <div className="clan-treasury__balances">
                <div className="clan-treasury__bal">🪙 <span>{formatNumber(Math.floor(treasury.gold || 0))}</span> <small>{t('res.gold')}</small></div>
                <div className="clan-treasury__bal">🍖 <span>{formatNumber(Math.floor(treasury.food || 0))}</span> <small>{t('res.food')}</small></div>
                <div className="clan-treasury__bal">🪵 <span>{formatNumber(Math.floor(treasury.wood || 0))}</span> <small>{t('res.wood')}</small></div>
                <div className="clan-treasury__bal">⛏️ <span>{formatNumber(Math.floor(treasury.ore || 0))}</span> <small>{t('res.ore')}</small></div>
                <div className="clan-treasury__bal">💎 <span>{(treasury.tons || 0).toFixed(2)}</span> <small>GRAM</small></div>
              </div>
              <div className="clan-treasury__info">{(() => {
                const bonusPct = clanInfo?.clanBonuses?.treasury_bonus_pct || 0;
                const mult = 1 + bonusPct / 100;
                const bRate = +(5 * mult).toFixed(1);
                const pRate = +(3 * mult).toFixed(1);
                const base = t('clan.treasuryAutoBase') || `${bRate}% / ${pRate}%`;
                return `${t('common.auto') || 'Auto'}: ${bRate}% ${t('clan.fromBattles') || 'from battles'}, ${pRate}% ${t('clan.fromProduction') || 'from production'}${bonusPct > 0 ? ` (+${bonusPct}% ${t('clan.treasuryGrowthBonus') || 'bonus'})` : ''}`;
              })()}</div>

              {treasuryLoans.length > 0 && (
                <>
                  <div className="clan-panel__section-title" style={{marginTop: 10}}>💰 {t('clan.loansTitle')}</div>
                  <div className="clan-treasury__log">
                    {treasuryLoans.map(l => (
                      <div key={l.id} className="clan-treasury__log-entry">
                        {l.username}{l.inClan ? '' : ` (${t('clan.loanLeft')})`} — {[['gold', '🪙'], ['food', '🍖'], ['wood', '🪵'], ['ore', '⛏️']].filter(([r]) => (l.debt?.[r] || 0) > 0).map(([r, ic]) => `${ic}${formatNumber(Math.ceil(l.debt[r]))}`).join(' ')}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {canDistribute && (
                <>
                  <div className="clan-panel__section-title" style={{marginTop: 10}}>{t('clan.distribute')}</div>
                  {loanOnly ? (
                    <div className="clan-treasury__info">💰 {t('clan.loanTreasurerOnly')}. {t('clan.loanHint', { pct: loanRepayPct })}</div>
                  ) : (
                    <label className="clan-treasury__info" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input type="checkbox" checked={loanMode} onChange={e => { setLoanMode(e.target.checked); setDistributeAmounts(prev => ({ ...prev, tons: 0 })); }} />
                      <span>{t('clan.loanMode')}{loanMode ? `: ${t('clan.loanHint', { pct: loanRepayPct })}` : ''}</span>
                    </label>
                  )}
                  <div className="clan-treasury__distribute">
                    {/* Native <select> popup does not open in some Telegram webviews — custom inline picker. */}
                    {(() => {
                      const sel = members.find(m => String(m.id) === String(distributeTarget));
                      return (
                        <>
                          <button type="button" className="clan-treasury__picker-btn" onClick={() => setMemberPickerOpen(v => !v)}>
                            <span>{sel ? `${sel.displayName || sel.username || sel.id} (${getRoleLabel(sel.role)})` : t('clan.selectMember')}</span>
                            <span>{memberPickerOpen ? '▴' : '▾'}</span>
                          </button>
                          {memberPickerOpen && (
                            <div className="clan-treasury__picker-list">
                              {members.map(m => (
                                <button
                                  type="button"
                                  key={m.id}
                                  className={`clan-treasury__picker-item${String(m.id) === String(distributeTarget) ? ' clan-treasury__picker-item--active' : ''}`}
                                  onClick={() => { setDistributeTarget(String(m.id)); setDistributeAmounts({}); setMemberPickerOpen(false); }}
                                >
                                  {m.displayName || m.username || m.id} ({getRoleLabel(m.role)})
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      );
                    })()}
                    {distributeTarget && (() => {
                      const targetMember = members.find(m => String(m.id) === String(distributeTarget));
                      const tt = targetMember?.totalTroops || 0;
                      const estFoodPerH = Math.round(tt * 0.13);
                      const estWoodPerH = Math.round(tt * 0.03);
                      const estOrePerH = Math.round(tt * 0.01);
                      return <>
                        {tt > 500 && (
                          <div style={{ background: 'rgba(255,152,0,0.12)', border: '1px solid rgba(255,152,0,0.3)', borderRadius: 8, padding: '6px 10px', marginBottom: 8, fontSize: 12, color: '#ffb74d' }}>
                            ⚠️ {t('clan.upkeepWarning') || 'This player\'s army consumes resources every hour'}:
                            <div style={{ marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11, color: '#fff' }}>
                              <span>🍖 ~{formatNumber(estFoodPerH)}/h</span>
                              <span>🪵 ~{formatNumber(estWoodPerH)}/h</span>
                              <span>⛏️ ~{formatNumber(estOrePerH)}/h</span>
                              <span style={{ color: '#aaa' }}>({formatNumber(tt)} {t('clan.troops') || 'troops'})</span>
                            </div>
                          </div>
                        )}
                        <div className="clan-treasury__inputs">
                          {[['gold', '🪙'], ['food', '🍖'], ['wood', '🪵'], ['ore', '⛏️'], ['tons', '💎']].filter(([r]) => !(r === 'tons' && (loanOnly || loanMode))).map(([r, icon]) => {
                            const maxVal = treasury[r] || 0;
                            const val = distributeAmounts[r] || 0;
                            const over = val > maxVal && maxVal > 0;
                            return (
                            <div key={r} className="clan-treasury__input-row">
                              <span>{icon}</span>
                              <input type="number" inputMode="numeric" min={0} max={maxVal} value={distributeAmounts[r] || ''} onChange={e => {
                                const v = +e.target.value || 0;
                                setDistributeAmounts(prev => ({...prev, [r]: Math.min(v, maxVal)}));
                              }} placeholder={`max ${Math.floor(maxVal)}`} style={over ? { borderColor: '#ff5252' } : undefined} />
                            </div>
                            );
                          })}
                        </div>
                        <button className="clan-panel__btn" onClick={handleDistribute} disabled={loading || !Object.values(distributeAmounts).some(v => v > 0)}>
                          {t('clan.send')}
                        </button>
                        {distributeResult && (Date.now() - distributeResult.ts < 15000) && (
                          <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, fontSize: 12,
                            background: distributeResult.wasCut ? 'rgba(255,82,82,0.12)' : 'rgba(76,175,80,0.12)',
                            border: `1px solid ${distributeResult.wasCut ? 'rgba(255,82,82,0.3)' : 'rgba(76,175,80,0.3)'}`,
                            color: distributeResult.wasCut ? '#ff8a80' : '#a5d6a7' }}>
                            {distributeResult.wasCut
                              ? `⚠️ ${t('clan.distributeCapped') || 'Treasury had less than requested. Actually sent'}:`
                              : `✅ ${distributeResult.loan ? t('clan.loanSent') : (t('clan.distributeSuccess') || 'Sent to')} ${distributeResult.targetName}:`}
                            <div style={{ marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11 }}>
                              {Object.entries(distributeResult.actual).map(([r, v]) => {
                                const icons = { gold: '🪙', food: '🍖', wood: '🪵', ore: '⛏️', tons: '💎' };
                                const req = distributeResult.requested[r] || 0;
                                const cut = req > v;
                                return <span key={r} style={cut ? { color: '#ff8a80' } : undefined}>
                                  {icons[r]||r} {formatNumber(v)}{cut ? ` / ${formatNumber(req)}` : ''}
                                </span>;
                              })}
                            </div>
                          </div>
                        )}
                      </>;
                    })()}
                  </div>
                </>
              )}

              {/* Log with filters */}
              <div className="clan-panel__section-title" style={{marginTop: 10}}>
                {t('clan.recentOps')}
              </div>
              <div className="clan-treasury__log-filters">
                <select value={treasuryLogFilter} onChange={e => { setTreasuryLogFilter(e.target.value); loadTreasuryLog(e.target.value, treasuryLogSort); }}>
                  <option value="all">{t('clan.filterAll') || trx("Все")}</option>
                  <option value="income">📥 {t('clan.filterIncome') || 'Income'}</option>
                  <option value="donate">🎁 {t('clan.filterDonations') || 'Donations'}</option>
                  <option value="distribute">📤 {t('clan.filterDistributions') || 'Distributions'}</option>
                  <option value="research">🔬 {t('clan.filterResearch') || 'Research'}</option>
                </select>
                <select value={treasuryLogSort} onChange={e => { setTreasuryLogSort(e.target.value); loadTreasuryLog(treasuryLogFilter, e.target.value); }}>
                  <option value="date">🕒 {t('clan.byDate') || 'By date'}</option>
                  <option value="name">👤 {t('clan.byName') || 'By name'}</option>
                </select>
              </div>
              <div className="clan-treasury__log">
                {treasuryLog.length === 0 && <div className="clan-panel__empty">{t('clan.noLogEntries') || 'No entries for this filter'}</div>}
                {treasuryLog.map((entry, i) => {
                  const parts = Object.entries(entry.amounts || {}).filter(([,v]) => v > 0).map(([r, v]) => {
                    const icon = r === 'tons' ? '💎' : r === 'gold' ? '🪙' : r === 'food' ? '🍖' : r === 'wood' ? '🪵' : '⛏️';
                    const display = r === 'tons' ? v.toFixed(2) : v < 1 ? v.toFixed(1) : formatNumber(Math.round(v));
                    return `${icon}${display}`;
                  }).join(' ');
                  const time = new Date(entry.ts * 1000).toLocaleString('en', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
                  const srcLabel = entry.source === 'collect' ? `🏭 ${t('common.auto')}` : entry.source === 'battle' ? '⚔️' : '';
                  if (entry.type === 'income') return <div key={i} className="clan-treasury__log-entry clan-treasury__log-entry--income">{srcLabel} {entry.username} — {parts} <span>{time}</span></div>;
                  if (entry.type === 'distribute') return <div key={i} className="clan-treasury__log-entry clan-treasury__log-entry--distribute">{entry.loan ? '💰📤' : '📤'} → {entry.toUsername}{entry.loan ? ` (${t('clan.loanTag')})` : ''} — {parts} <span>{time}</span></div>;
                  if (entry.type === 'loan_repay') return <div key={i} className="clan-treasury__log-entry clan-treasury__log-entry--income">💰↩️ {entry.username} ({t('clan.loanRepayTag')}) — {parts} <span>{time}</span></div>;
                  if (entry.type === 'donate') return <div key={i} className="clan-treasury__log-entry clan-treasury__log-entry--donate">🎁 {entry.username} — {parts} <span>{time}</span></div>;
                  if (entry.type === 'research') return <div key={i} className="clan-treasury__log-entry clan-treasury__log-entry--research">🔬 {entry.techName} {t('common.level')}{entry.newLevel} — {parts} <span>{time}</span></div>;
                  return null;
                })}
              </div>

              <button className="clan-panel__btn clan-panel__btn--secondary" style={{marginTop: 10}} onClick={() => setShowTreasury(false)}>{t('clan.close')}</button>
            </div>
          </div>
        )}

        {/* ─── DONATE MODAL ─── */}
        {showDonate && (
          <div className="clan-panel__modal" onClick={() => { setShowDonate(false); setDonateAmounts({}); setDonateConfirmStep(false); }}>
            <div className="clan-panel__modal-content" onClick={e => e.stopPropagation()}>
              <button className="clan-panel__close" onClick={() => { setShowDonate(false); setDonateAmounts({}); setDonateConfirmStep(false); }}>✕</button>
              <div className="clan-panel__modal-title">🎁 {t('clan.donateTitle')}</div>
              {donateConfirmStep ? (
                <div style={{textAlign: 'center', padding: '12px 0'}}>
                  <div style={{fontSize: '1.1em', fontWeight: 600, marginBottom: 8}}>⚠️ {t('clan.donateConfirmTitle') || 'Confirm donation'}</div>
                  <div style={{marginBottom: 12, color: '#f5a623'}}>
                    {Object.entries(donateAmounts).filter(([,v]) => v > 0).map(([r,v]) => {
                      const icons = {gold:'🪙',food:'🍖',wood:'🪵',ore:'⛏️',tons:'💎'};
                      return <div key={r}>{icons[r]||''} {v} {r.toUpperCase()}</div>;
                    })}
                  </div>
                  <div style={{fontSize: '0.85em', opacity: 0.7, marginBottom: 12}}>{t('clan.donateConfirmHint') || 'This action cannot be undone'}</div>
                  <button className="clan-panel__btn" onClick={handleDonateClick} disabled={loading} style={{marginRight: 8}}>
                    {t('clan.confirmDonate') || 'Confirm'}
                  </button>
                  <button className="clan-panel__btn clan-panel__btn--secondary" onClick={() => setDonateConfirmStep(false)}>
                    {t('clan.cancel')}
                  </button>
                </div>
              ) : (
                <>
                  <div className="clan-treasury__inputs">
                    {[['gold', '🪙 Gold'], ['food', '🍖 Food'], ['wood', '🪵 Wood'], ['ore', '⛏️ Ore'], ['tons', '💎 GRAM']].map(([r, label]) => {
                      const bal = r === 'tons' ? (playerTons || 0) : (playerResources?.[r] || 0);
                      const entered = donateAmounts[r] || 0;
                      const overBal = entered > bal;
                      return (
                        <div key={r} className="clan-treasury__input-row">
                          <span>{label} <span style={{fontSize: '0.75em', opacity: 0.5}}>({r === 'tons' ? bal.toFixed(2) : formatNumber(Math.floor(bal))})</span></span>
                          <input type="number" inputMode="numeric" min={0} max={bal} value={donateAmounts[r] || ''} onChange={e => {
                            const v = +e.target.value || 0;
                            setDonateAmounts(prev => ({...prev, [r]: Math.min(v, bal)}));
                          }} placeholder="0" style={overBal ? {borderColor: '#e74c3c'} : undefined} />
                          <button type="button" style={{fontSize: '0.7em', padding: '2px 6px', opacity: 0.7, background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 4, color: '#fff', cursor: 'pointer'}} onClick={() => setDonateAmounts(prev => ({...prev, [r]: r === 'tons' ? +bal.toFixed(3) : Math.floor(bal)}))}>MAX</button>
                        </div>
                      );
                    })}
                  </div>
                  <button className="clan-panel__btn" onClick={handleDonateClick} disabled={loading || !Object.values(donateAmounts).some(v => v > 0)}>
                    {t('clan.donate')}
                  </button>
                  <button className="clan-panel__btn clan-panel__btn--secondary" onClick={() => { setShowDonate(false); setDonateAmounts({}); }}>{t('clan.cancel')}</button>
                </>
              )}
            </div>
          </div>
        )}

        {/* ─── CONFIRM MODAL ─── */}
        {tonConfirm && (
          <TonConfirmDialog
            title={tonConfirm.title}
            description={tonConfirm.desc}
            tonCost={tonConfirm.cost}
            currentTons={playerTons || 0}
            onConfirm={() => { tonConfirm.action(); setTonConfirm(null); }}
            onCancel={() => setTonConfirm(null)}
          />
        )}

        {confirmAction && (
          <div className="clan-panel__modal" onClick={() => setConfirmAction(null)}>
            <div className="clan-panel__modal-content" onClick={e => e.stopPropagation()}>
              {confirmAction.type === 'pick-transfer' ? (
                <>
                  <div className="clan-panel__modal-title">👑 {t('clan.transferLeader') || 'Transfer leadership'}</div>
                  <div className="clan-panel__transfer-list">
                    {sortedMembers.filter(m => m.id !== clan?.leaderId).map(m => (
                      <button
                        key={m.id}
                        className="clan-panel__transfer-item"
                        onClick={() => setConfirmAction({ type: 'transfer', id: m.id, name: m.displayName || m.username || m.id })}
                      >
                        {getRoleIcon(m.role)} {m.displayName || m.username || m.id}
                        <span style={{opacity:0.6, marginLeft: 8}}>⚡{formatNumber(m.power || 0)}</span>
                      </button>
                    ))}
                  </div>
                  <button className="clan-panel__btn clan-panel__btn--secondary" style={{marginTop: 8}} onClick={() => setConfirmAction(null)}>{t('clan.cancel')}</button>
                </>
              ) : (
                <>
                  <div className="clan-panel__modal-title">
                    {confirmAction.type === 'kick' && t('clan.kickConfirm', { name: confirmAction.name })}
                    {confirmAction.type === 'leave' && t('clan.leaveConfirm')}
                    {confirmAction.type === 'dissolve' && t('clan.dissolveConfirm')}
                    {confirmAction.type === 'transfer' && t('clan.transferConfirm', { name: confirmAction.name })}
                  </div>
                  <div className="clan-panel__modal-actions">
                    <button className="clan-panel__btn clan-panel__btn--danger" onClick={() => {
                      if (confirmAction.type === 'kick') handleKick(confirmAction.id);
                      else if (confirmAction.type === 'leave') handleLeave();
                      else if (confirmAction.type === 'dissolve') handleDissolve();
                      else if (confirmAction.type === 'transfer') handleTransferLeader(confirmAction.id);
                      setConfirmAction(null);
                    }}>
                      {t('clan.confirm')}
                    </button>
                    <button className="clan-panel__btn clan-panel__btn--secondary" onClick={() => setConfirmAction(null)}>{t('clan.cancel')}</button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      <ClanWarPanel open={showClanWar} onClose={() => setShowClanWar(false)} />
    </div>
  );
}
