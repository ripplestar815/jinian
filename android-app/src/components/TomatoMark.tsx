interface Props {
  bursting?: boolean;
}

/** 手绘小番茄：方格里的诱饵、游戏目标与爆开反馈共用 */
export function TomatoMark({ bursting = false }: Props) {
  return (
    <span className={`tomato-mark${bursting ? ' is-bursting' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 64 64" focusable="false">
        <path className="tomato-leaf" d="M31 18 C26 12 21 11 17 13 C21 17 26 19 31 19 Z" />
        <path className="tomato-leaf" d="M33 18 C38 12 43 11 47 13 C43 17 38 19 33 19 Z" />
        <path className="tomato-stem" d="M32 19 C32 14 32 11 34 7" />
        <path
          className="tomato-body"
          d="M32 16 C44 15 54 22 54.5 34 C55 46 45 55 32.5 55.5 C20 56 9.5 48 9.5 35.5 C9.5 24 20 17 32 16 Z"
        />
        <path className="tomato-shine" d="M20 26 C23 22 27 21 31 21" />
        <circle className="tomato-cheek" cx="20.5" cy="39.5" r="3" />
        <circle className="tomato-cheek" cx="43.5" cy="39.5" r="3" />
        <circle className="tomato-eye" cx="25" cy="35" r="1.7" />
        <circle className="tomato-eye" cx="39" cy="35" r="1.7" />
        <path className="tomato-smile" d="M27 40 Q32 44 37 40" />
      </svg>
      {bursting ? (
        <span className="tomato-burst">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
      ) : null}
    </span>
  );
}
