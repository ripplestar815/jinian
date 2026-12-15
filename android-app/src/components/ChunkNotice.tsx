import type { ChunkAnalysis } from '../lib/backup';

/** 恢复前展示分片缺失、重复、混选等提示；没有问题时什么都不渲染 */
export function ChunkNotice({ analysis }: { analysis: ChunkAnalysis }) {
  if (analysis.issues.length === 0) return null;
  return (
    <div className="chunk-notice" role="status">
      {analysis.issues.map((issue, index) => (
        <p key={`${index}-${issue}`}>{issue}</p>
      ))}
    </div>
  );
}
