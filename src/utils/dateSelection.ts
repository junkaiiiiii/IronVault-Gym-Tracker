export const localDayDate = (value: number = Date.now(), offset = 0) => {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date;
};

export const earliestBlockStartDate = (weeks: number, now = Date.now()) => {
  const monday = localDayDate(now);
  const daysSinceMonday = (monday.getDay() + 6) % 7;
  monday.setDate(monday.getDate() - daysSinceMonday - (Math.max(1, weeks) - 1) * 7);
  return monday;
};

export const pickerInitialDate = (
  value: Date | null,
  mode: "date" | "time",
  minimumDate?: Date,
  maximumDate?: Date,
) => {
  let date = value && Number.isFinite(value.getTime()) ? new Date(value) : new Date();
  if (mode === "date") {
    date = localDayDate(date.getTime());
    if (minimumDate && date < minimumDate) date = new Date(minimumDate);
    if (maximumDate && date > maximumDate) date = new Date(maximumDate);
  }
  return date;
};
