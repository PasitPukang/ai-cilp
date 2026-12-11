const LAST_SERIES_KEY = 'clip.lastSeriesId';

/** The series last picked on วันนี้ or ซีรีส์, so both pages open on it. */
export function readLastSeries(): string | null {
  try {
    return localStorage.getItem(LAST_SERIES_KEY);
  } catch {
    return null;
  }
}

export function saveLastSeries(id: string) {
  try {
    localStorage.setItem(LAST_SERIES_KEY, id);
  } catch {
    /* storage unavailable: choice just is not remembered */
  }
}
