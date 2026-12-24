import { useId, useRef, useState } from 'react';
import { Button } from '@cofy-x/camp-platinum';

export function WorkSearch({
  query,
  onSearch,
}: {
  query: string;
  onSearch: (term: string) => void;
}) {
  const [term, setTerm] = useState(query);
  const [opened, setOpened] = useState(false);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const expanded = opened || Boolean(query || term);
  const same = term.trim() === query;

  function close() {
    if (query) {
      onSearch('');
      return;
    }
    setTerm('');
    setOpened(false);
    requestAnimationFrame(() => {
      if (trigger.current?.getClientRects().length) trigger.current.focus();
      else input.current?.focus();
    });
  }

  return (
    <>
      <Button
        ref={trigger}
        variant="text"
        className="work-search-trigger"
        aria-expanded={expanded}
        aria-label="Show search"
        aria-controls={id}
        onClick={() => {
          setOpened(true);
          requestAnimationFrame(() => input.current?.focus());
        }}
      >
        Find
      </Button>
      <form
        id={id}
        role="search"
        aria-label="Work"
        className="work-search"
        data-expanded={expanded || undefined}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          event.stopPropagation();
          event.preventDefault();
          close();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!same) onSearch(term);
        }}
      >
        <input
          ref={input}
          type="search"
          aria-label="Find a goal"
          placeholder="Find a goal"
          className="p9-field"
          value={term}
          maxLength={128}
          onChange={(event) => {
            setTerm(event.target.value);
            if (!event.target.value && query) onSearch('');
          }}
        />
        {query && same ? (
          <Button variant="text" onClick={close}>
            Clear
          </Button>
        ) : (
          <>
            {!same && (
              <Button variant="text" type="submit">
                Find
              </Button>
            )}
            <Button
              className="work-search-cancel"
              variant="text"
              onClick={close}
            >
              Cancel
            </Button>
          </>
        )}
      </form>
    </>
  );
}
