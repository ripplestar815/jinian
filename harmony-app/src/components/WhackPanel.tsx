import { formatTimer } from '../lib/focus';
import type { WhackPhase } from '../lib/whack';

type PanelPhase = Exclude<WhackPhase, 'idle' | 'burst'>;

interface Props {
  phase: PanelPhase;
  countdownLeft: number;
  elapsedSeconds: number;
  lives: number;
  maxLives: number;
  speed: number;
  score: number;
  best: number;
  newBest: boolean;
  soundOn: boolean;
  onToggleSound: () => void;
  onReplay: () => void;
  onExit: () => void;
}

/** 五周方格下方：游戏时替换当天专注详情，显示倒计时、机会、得分和操作 */
export function WhackPanel({
  phase,
  countdownLeft,
  elapsedSeconds,
  lives,
  maxLives,
  speed,
  score,
  best,
  newBest,
  soundOn,
  onToggleSound,
  onReplay,
  onExit,
}: Props) {
  const status =
    phase === 'countdown'
      ? `倒计时 · ${countdownLeft}`
      : phase === 'playing'
        ? `已坚持 ${formatTimer(elapsedSeconds)}`
        : '失败';

  return (
    <div className="focus-day-detail whack-panel" role="group" aria-label="番茄打地鼠">
      <div className="whack-head">
        <span className="whack-head-left">
          <span className="whack-title">番茄打地鼠</span>
          <button
            type="button"
            className={`heatmap-sound whack-sound${soundOn ? ' is-on' : ''}`}
            aria-pressed={soundOn}
            aria-label={soundOn ? '关闭番茄音效' : '开启番茄音效'}
            title="打中番茄会按随机乐谱弹一个音，点错会有提示音"
            onClick={onToggleSound}
          >
            <span aria-hidden="true">♪</span> {soundOn ? '开' : '关'}
          </button>
        </span>
        <span className={`whack-status is-${phase}`} aria-live="polite">
          {status}
        </span>
      </div>

      <div className="whack-meta">
        <span className="whack-lives" aria-label={`剩余 ${lives} 次机会`}>
          <span>机会</span>
          <span className="whack-life-dots" aria-hidden="true">
            {Array.from({ length: maxLives }).map((_, index) => (
              <i key={index} className={index < lives ? 'is-left' : ''} />
            ))}
          </span>
        </span>
        <span className="whack-speed" aria-label={`当前速度 ${speed.toFixed(2)} 倍`}>
          速度 ×{speed.toFixed(2)}
        </span>
      </div>

      <div className="focus-day-stats whack-scores">
        <div className="focus-day-stat">
          <b>{score}</b>
          <span>本轮得分</span>
        </div>
        <div className="focus-day-stat">
          <b>{best}</b>
          <span>历史最佳</span>
        </div>
      </div>

      {phase === 'result' ? (
        <p className="whack-result" aria-live="polite">
          {newBest
            ? `新纪录！本轮打中 ${score} 颗番茄`
            : `${maxLives} 次机会用完了，本轮打中 ${score} 颗番茄`}
        </p>
      ) : null}

      <div className="whack-actions">
        {phase === 'result' ? (
          <button type="button" className="btn-primary whack-replay" onClick={onReplay}>
            再玩一局
          </button>
        ) : null}
        <button type="button" className="btn-ghost whack-exit" onClick={onExit}>
          退出
        </button>
      </div>
    </div>
  );
}
