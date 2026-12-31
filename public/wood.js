// Rough firewood estimate. Used by the build (per property) and by the planner (trees removed).
//
// LiDAR finds one tree per canopy peak, roughly 100 per hectare, while real stands have several
// hundred stems per hectare, so counting trees one by one badly underestimates wood. Instead each
// detected tree stands for its share of the wooded area, and wood volume is taken from canopy
// height: about 10 m³ of stem wood per hectare for each metre of height (a 15 m stand holds about
// 150 m³/ha, close to typical well-stocked Maritime woodlots of 20 to 30 cords per acre). One full
// cord (128 cu ft stacked) holds about 2.3 m³ of solid wood. Treat results as plus or minus half.
const M3_PER_HA_PER_M = 10;
const M3_PER_CORD = 2.3;
// Cords represented by a detected tree of this height covering areaM2 of woods.
export function treeCords(height, areaM2) {
  if (height < 5) return 0; // brush and saplings
  return (M3_PER_HA_PER_M * height * areaM2) / 10000 / M3_PER_CORD;
}
// Common rule of thumb for a managed woodlot in the Maritimes: about half a cord per acre of woods per
// year can be cut indefinitely.
export const SUSTAINABLE_CORDS_PER_ACRE = 0.5;
