// Sun position from latitude, day of the year and local solar time (12:00 = sun due south).
// Simple formulas (declination from the day of the year, no equation of time), within about a degree,
// which is plenty for shade and daylight estimates.
const RAD = Math.PI / 180;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

export const declination = (day) => 23.44 * RAD * Math.sin((2 * Math.PI * (284 + day)) / 365);

// Elevation and azimuth (radians; azimuth clockwise from north) of the sun.
export function solarPosition(latDeg, day, hours) {
  const lat = latDeg * RAD, dec = declination(day), ha = 15 * RAD * (hours - 12);
  const el = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) + Math.PI;
  return { el, az };
}

// Sunrise and sunset in solar hours (sun centre on a flat horizon).
export function sunTimes(latDeg, day) {
  const c = -Math.tan(latDeg * RAD) * Math.tan(declination(day));
  const h = Math.acos(Math.min(1, Math.max(-1, c))) / (15 * RAD);
  return { rise: 12 - h, set: 12 + h, length: 2 * h };
}

export function dayLabel(day) {
  let m = 11;
  while (m > 0 && day <= MONTH_START[m]) m--;
  return `${MONTHS[m]} ${day - MONTH_START[m]}`;
}

export const fmtHours = (h) => {
  const H = Math.floor(h + 1e-6), M = Math.round((h - H) * 60);
  return M === 60 ? `${H + 1}:00` : `${H}:${String(M).padStart(2, "0")}`;
};
