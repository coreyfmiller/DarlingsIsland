// Shared settings for the Darlings Island build scripts.
import proj4 from "proj4";
import path from "node:path";
import { fileURLToPath } from "node:url";

// EPSG:2953 NAD83(CSRS) / New Brunswick Stereographic. All local work is done in this metric grid.
proj4.defs(
  "EPSG:2953",
  "+proj=sterea +lat_0=46.5 +lon_0=-66.5 +k=0.999912 +x_0=2500000 +y_0=7500000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs"
);
// EPSG:3979 NAD83(CSRS) / Canada Atlas Lambert. The NRCan HRDEM mosaic is stored in this.
proj4.defs(
  "EPSG:3979",
  "+proj=lcc +lat_0=49 +lon_0=-95 +lat_1=49 +lat_2=77 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs"
);

export const toNB = proj4("EPSG:4326", "EPSG:2953");
export const nbToLambert = proj4("EPSG:2953", "EPSG:3979");
export const nbToWgs = proj4("EPSG:2953", "EPSG:4326");

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CACHE = path.join(ROOT, "cache");
export const OUT = path.join(ROOT, "public", "data");

// Darlings Island boundary from OpenStreetMap relation 19842275, padded by PAD metres.
const BBOX_WGS = { west: -65.9088, south: 45.4799, east: -65.8535, north: 45.5204 };
const PAD = 800;

function computeExtent() {
  const corners = [
    [BBOX_WGS.west, BBOX_WGS.south],
    [BBOX_WGS.east, BBOX_WGS.south],
    [BBOX_WGS.east, BBOX_WGS.north],
    [BBOX_WGS.west, BBOX_WGS.north],
  ].map((c) => toNB.forward(c));
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  // Snap to whole CHUNK multiples so the terrain divides evenly into chunks.
  const minX = Math.floor((Math.min(...xs) - PAD) / CHUNK) * CHUNK;
  const minY = Math.floor((Math.min(...ys) - PAD) / CHUNK) * CHUNK;
  const maxX = Math.ceil((Math.max(...xs) + PAD) / CHUNK) * CHUNK;
  const maxY = Math.ceil((Math.max(...ys) + PAD) / CHUNK) * CHUNK;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

// Terrain is split into square chunks, each with its own aerial photo texture.
export const CHUNK = 500; // metres
export const TERRAIN_STEP = 2; // metres between terrain mesh vertices
export const IMAGE_PX = 1024;
// Tree positions are stored as Uint16 in 1/8 m units, enough for extents up to 8 km.
export const TREE_POS_SCALE = 8; // aerial photo pixels per chunk (about 0.5 m per pixel)
export const EXTENT = computeExtent();
