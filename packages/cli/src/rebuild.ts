// 実行中の変更をまとめ、次の描き直しを直列に回す。遅い描画が新しい描画を上書きしない。
export function serializedRebuild(make: () => Promise<void>): () => Promise<void> {
  let pending = false;
  let running: Promise<void> | null = null;
  return () => {
    pending = true;
    running ??= (async () => {
      try {
        while (pending) {
          pending = false;
          await make();
        }
      } finally { running = null; }
    })();
    return running;
  };
}
