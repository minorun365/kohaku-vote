import { RULES, formatJstTime } from '../../shared/event';
import { EXTEND_MS, GRACE_MS, PREDICTION_EXTEND_MS, type State } from '../../shared/game';
import type { HostAction } from './api';
import { isPractice, room } from './room';

const extendMinutes = PREDICTION_EXTEND_MS / EXTEND_MS;

export type RecoveryAction = { action: HostAction; name: string; note: string; danger?: boolean };

/** 予定どおりに進まないときの操作。いま押せるものだけを返す */
export function recoveryActions({ phase, voters, endsAt }: State, now: number): RecoveryAction[] {
  const { voteFrom, voteSeconds } = RULES[room];
  const actions: RecoveryAction[] = [];

  if (phase === 'predicting') {
    actions.push(
      { action: 'closePrediction', name: '予想を今すぐ締め切る', note: 'LTを早く始めるとき' },
      {
        action: 'extendPrediction',
        name: `予想の締切を${extendMinutes}分延ばす`,
        note: '開会が遅れているとき',
      },
    );
  }
  if (phase === 'talks') {
    actions.push({
      action: 'extendPrediction',
      name: `予想を${extendMinutes}分だけ再開する`,
      note: '開会が遅れて、先に締め切られたとき',
    });
  }
  if ((phase === 'predicting' || phase === 'talks') && now < voteFrom) {
    actions.push({
      action: 'startNow',
      name: '投票を今すぐ始める',
      note: `${formatJstTime(voteFrom)}を待たずに、${voteSeconds / 60}分の受付を始めます`,
    });
  }
  if (phase === 'voting') {
    actions.push({
      action: 'closeVote',
      name: '投票を今すぐ締め切る',
      note: `${GRACE_MS / 1000}秒後に発表できます`,
    });
  }
  if (phase === 'voting' || phase === 'closing' || phase === 'sealed') {
    actions.push({ action: 'cancelVote', name: '投票前に戻す', note: '間違えて始めたとき。入った票は残ります' });
  }
  if (phase === 'revealing' || phase === 'done') {
    actions.push({ action: 'cancelReveal', name: '発表を取り消す', note: '集計中に戻します。票は残ります' });
  }
  // 練習用の部屋では、「最初に戻す」が別にある
  if (!isPractice && (voters > 0 || endsAt)) {
    actions.push({
      action: 'reset',
      name: '票を0にしてやり直す',
      note: `${voters}人の投票を消して、投票前に戻します。予想は残ります`,
      danger: true,
    });
  }
  return actions;
}
