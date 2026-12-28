export function agentIcon(icon: string) {
  return (
    [
      'agent',
      'computer',
      'document',
      'notes',
      'terminal',
      'checklist',
      'conversation',
      'image',
    ].includes(icon)
      ? icon
      : 'agent'
  ) as
    | 'agent'
    | 'computer'
    | 'document'
    | 'notes'
    | 'terminal'
    | 'checklist'
    | 'conversation'
    | 'image';
}
