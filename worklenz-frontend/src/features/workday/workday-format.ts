const pad = (value: number) => String(value).padStart(2, '0');

/** `HH:MM:SS`; hours keep growing past 24 for a long-running workday. */
export const formatElapsed = (totalSeconds: number): string => {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
};
