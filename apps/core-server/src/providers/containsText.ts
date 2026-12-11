/** A case-insensitive substring match for search text typed by a person; regex characters match literally. */
export const containsText = (text: string) => ({ $regex: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' });
