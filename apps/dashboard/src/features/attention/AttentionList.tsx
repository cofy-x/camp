import { PixelIcon } from '@cofy-x/camp-platinum';
import { goalTitle } from '../../shared/content/goal-title';
import type { AttentionItem } from './api';
import './attention.css';

function actionLabel(item: AttentionItem) {
  if (item.workRecovery?.kind === 'reminder') return 'Open reminder…';
  if (item.source === 'delivery') return 'Check delivery…';
  if (item.source === 'review') {
    return item.kind === 'review' ? 'Review…' : 'Open review…';
  }
  if (item.kind === 'exception') return 'Check issue…';
  if (item.currentDecision?.kind === 'completion') return 'Review result…';
  return 'Answer…';
}

export function AttentionList({
  items,
  onOpen,
  showRoom = true,
}: {
  items: AttentionItem[];
  onOpen: (item: AttentionItem) => void;
  showRoom?: boolean;
}) {
  return (
    <ul className="attention-list" aria-label="Needs me">
      {items.map((item) => {
        const title =
          item.source === 'review' ? item.title : goalTitle(item.title);
        const prompt = item.workRecovery?.message || item.summary;
        const context =
          prompt && prompt !== item.title && prompt !== title ? title : '';
        return (
          <li key={item.id}>
            <button
              type="button"
              className="inbox-row"
              onClick={() => onOpen(item)}
            >
              <PixelIcon
                name={
                  item.source === 'review'
                    ? 'document'
                    : item.kind === 'exception'
                      ? 'info'
                      : 'conversation'
                }
                size={24}
              />
              <span className="inbox-copy">
                <strong>{prompt || title}</strong>
                {(context || showRoom) && (
                  <small>
                    {context && <span>{context}</span>}
                    {context && showRoom && ' · '}
                    {showRoom && <span>{item.roomName}</span>}
                  </small>
                )}
              </span>
              <span className="attention-action">{actionLabel(item)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
