import { useEffect, useRef } from 'react';
import { IdentityAvatar } from '../identity/IdentityAvatar';

export interface MentionSuggestion {
  id: string;
  name: string;
  handle: string;
  kind: 'agent' | 'person';
  avatar: string;
}

export function ComposerMentions({
  id,
  suggestions,
  suggestionIndex,
  activeMention,
  onSelect,
}: {
  id: string;
  suggestions: MentionSuggestion[];
  suggestionIndex: number;
  activeMention?: string;
  onSelect: (suggestion: MentionSuggestion) => void;
}) {
  const selectedMention = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedMention.current?.scrollIntoView({ block: 'nearest' });
  }, [activeMention]);

  if (!suggestions.length) return null;
  return (
    <div
      className="workspace-mentions"
      id={id}
      role="listbox"
      aria-label="Member mentions"
    >
      {suggestions.map((agent, index) => (
        <button
          id={`${id}-${agent.id}`}
          ref={index === suggestionIndex ? selectedMention : undefined}
          role="option"
          aria-selected={index === suggestionIndex}
          key={agent.id}
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onSelect(agent)}
        >
          <IdentityAvatar
            avatar={agent.avatar}
            kind={agent.kind === 'agent' ? 'agent' : 'member'}
            size={24}
          />
          <strong>{agent.name}</strong>
          <span>@{agent.handle}</span>
        </button>
      ))}
    </div>
  );
}
