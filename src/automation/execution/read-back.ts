/**
 * Agendor V3 reads records back in a different shape than it accepts them. These aliases expose the
 * read shape under the write-side field names, so a write is confirmed by what the API actually
 * returns. Aliases are only added: a field Agendor does not return stays missing and never confirms.
 */
function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const ADDRESS_ALIASES = {
  streetName: 'street_name',
  streetNumber: 'street_number',
  additionalInfo: 'additional_info',
  postalCode: 'postal_code',
} as const;

/** Task types are written as `WHATSAPP`/`REUNIAO` and read as labels such as `WhatsApp`/`Reunião`. */
export function taskTypeKey(value: unknown): unknown {
  return typeof value === 'string'
    ? value
        .normalize('NFD')
        .replace(/[^A-Za-z]/g, '')
        .toUpperCase()
    : value;
}

export function readBackView(record: unknown): unknown {
  const read = object(record);
  if (!read) return record;
  const view: Record<string, unknown> = { ...read };
  // Deals: written as `ownerUser: id`, read as `owner: { id }`. Organizations already read `ownerUser: { id }`.
  const owner = object(read.owner);
  if (view.ownerUser === undefined && owner) view.ownerUser = owner;
  // Tasks: written as `due_date`/`assigned_users: [id]`, read as `dueDate`/`assignedUsers: [{ id }]`.
  if (view.due_date === undefined && read.dueDate !== undefined) view.due_date = read.dueDate;
  if (view.assigned_users === undefined && Array.isArray(read.assignedUsers))
    view.assigned_users = read.assignedUsers.map((user) => object(user)?.id);
  if (read.dueDate !== undefined && read.type !== undefined) view.type = taskTypeKey(read.type);
  // Organizations and people: the address is read with camelCase keys.
  const address = object(read.address);
  if (address) {
    const aliased: Record<string, unknown> = { ...address };
    for (const [from, to] of Object.entries(ADDRESS_ALIASES))
      if (aliased[to] === undefined && address[from] !== undefined) aliased[to] = address[from];
    view.address = aliased;
  }
  return view;
}
