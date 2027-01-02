# Darlings Island 3D map

An interactive 3D model of Darlings Island (Town of Hampton, Kings County, NB) and the surrounding
6.5 x 7 km, viewed in a web browser. It shows real terrain, aerial photos, about 1,670 buildings and
about 198,000 trees, all from free government data.

## View it

```powershell
npm install
npm start
```

Open http://localhost:8080.

- Left-drag: move. Right-drag: rotate and tilt. Scroll: zoom.
- WASD (or arrow keys) move in the direction you are facing. Hold Shift to go 3x faster. Speed scales
  with zoom.
- Buttons switch between preset views. Checkboxes hide trees, buildings, shadows or water.
- Screen layout:
  - Left panel: views, PID search, the Measure / Sun hours / Line of sight tools, Drive, then
    sections that open and close (Show, Sun season and flood, Graphics, Help and credits; all closed
    at first). The button at its top right, or H, shrinks it to its title. Open sections and the
    shrunk state are remembered. The data credits are under Help and credits.
  - Right side: a card for each thing you pick. Property, building, sun hours or line of sight,
    measurement and flagged buildings. Each has a close button. In edit mode the planner takes the
    right side and the measure and sun cards sit beside it.
  - Top right: the sound button. Bottom left: elevation, coordinates and PID under the cursor.
- Esc unselects the property or building you clicked (after ending any tool that is picking).
- Grid (in Show): Off, On cleared land (only where the planner has removed trees) or Everywhere.
  Draws 5 m lines and heavier 25 m lines draped on the ground, coloured by slope: green under 5 %,
  yellow about 10 %, orange 15 %, red 20 % and steeper. 5 m lines fade out past about 500 m.
- The time-of-day slider moves the sun (mid-July sun path).
- Point at the map to see the elevation, coordinates and property PID under the cursor.
- Click a property, or type a PID in the search box, to highlight it and see its lot size, usable
  farmland, tree cover, wetland, buildings and elevation range.

## Measuring distance

Click **Measure distance** (or press M), then click points on the map. It works in normal view and in
edit mode, and dragging still moves the map.

- The Measure card shows the total map distance (straight lines between your points, as on a survey plan),
  the distance over the ground (following hills), the height change, and each leg. Metres and feet;
  km and miles over 1 km.
- A label next to the cursor shows the length of the next leg and the new total.
- Double-click or Enter finishes the line. The next click starts a new one.
- Backspace removes the last point. Esc clears the line; a second Esc turns the tool off. Right-click (without dragging) cancels:
  it clears the line and turns the tool off. Right-drag still rotates the view.
- Clicking a roof measures to the roof. The line is drawn on top of trees so it stays visible.

Accuracy depends on where you click: the elevation data is on a 1 m grid and the photos are about
0.5 m per pixel. `node scripts/test-measure.mjs` checks the tool in headless Chrome.

## Buildings: info and flagging wrong ones
Click a building to see its GeoNB building ID, latitude/longitude, PID, floor area and the height the
model gave it (outlined in blue). **Copy details** copies that as one line of text. **Flag as wrong**
saves it with a short note (for example "1-storey shed"); flags are kept in the browser and listed
under the building box, with **Copy all** and **Save file** to send them on.
## Sun hours, line of sight, flood level
- **Date** and **Time of day** set the sun. Times are sun time (12:00 = sun due south).
- **Sun hours**, then click a spot: hours of direct sun on the chosen date, on Jun 21 and on Dec 21,
  with a bar showing when through the day the spot is in sun. Trees, buildings and hills cast shade.
  Trees count as solid all year, so winter shade under bare hardwoods is overstated.
- **Line of sight**, then click a spot: ground within 1.5 km that can be seen from there turns
  yellow. The **From** box sets the eye height (standing, 2nd-floor window, roof or tower). It works
  both ways: someone standing on yellow ground could see the spot. Existing buildings and standing
  trees block the view; trees cleared in the plan don't. Planned buildings are not counted yet.
- **Flood level** raises the river and reports how much land and how many buildings are reached. It
  only changes the picture; drive mode still uses the normal river level.
## Firewood
The property box shows a rough firewood estimate for the lot (hardwood and softwood cords standing,
and about how much the woods could give each year at half a cord per acre). In edit mode the trees
removed by the plan are shown with their cords of wood. The method is in `public/wood.js`; treat the
numbers as plus or minus half.
## Drive mode

Pick a vehicle (pickup truck or boat) and click **Drive**. The map panels
hide while you drive.
- The pickup starts on the nearest mapped road to the middle of the view, in the right-hand lane,
  facing whichever way along the road is closer to the camera's direction. OSM driveways and lanes
  are used only when no road is within 1.5 km, and the nearest free spot after that.
- The boat (29 ft saltwater center console with three outboards and a T-top, seats about 8,
  `public/boat.js`) starts in the nearest open water: at least 0.4 m deep under the hull and 14 m
  all around, so not in a marsh pool. It
  faces the longest clear run of water. Switching between the boat and a land vehicle while driving
  moves you to water or the nearest road. The river surface is hidden inside the hull, so it
  doesn't show through the floor when the stern squats.
- Sound (`public/sound.js`, off by default; the speaker button at the top right of the screen or N, remembered): made live in the browser with
  Web Audio, no recordings. Truck: a V8 note that follows the rpm of a 6-speed automatic (it drops
  at each shift), tyre noise that gets rougher off-road, and wind with speed. Boat: three outboards
  slightly out of tune with each other so they beat, gear whine, hull slap and spray with speed,
  and lapping water at idle. A thump when you hit something. R puts the boat back in open water.
- Boat handling: up to about 85 km/h (0 to 50 in about 4 s), turns wider than the truck, reverse 8 km/h, S slows it by reversing the prop. It steers
  better with speed, slides a little through turns, lifts its bow getting onto the plane, leans into
  turns and leaves a wake. It floats at the normal river level, needs 0.3 m of water (the river bed
  is not in the elevation data, so everywhere more than 0.3 m under the surface counts as deep
  enough), runs aground at the shore and passes under bridges.

| Action | Keyboard / mouse | Game controller |
| --- | --- | --- |
| Accelerate | W or Up | Right trigger |
| Brake, then reverse | S or Down | Left trigger |
| Steer | A D or Left Right | Left stick |
| Handbrake | Space | A |
| Camera: chase, driver, overhead | C | Y |
| Sound on / off | N | |
| Reset (back on the wheels at the nearest free spot) | R | X |
| Look around | Drag the mouse (eases back after 2.5 s) | Right stick |
| Chase camera distance | Mouse wheel | |
| Exit | Esc or the Exit button | View / Back |

- The vehicle follows the ground under its four wheels and tilts with it. Climbs slow it down;
  past its limit (70 %) the wheels spin and it rolls back.
- Top speeds: pickup 100 km/h on paved roads and 50 off-road.
  Gravel roads are 70 % of the paved speed. Roads come from the NB Road Network.
- It stops at buildings (existing and planned), the river, the map edge and trees. Trees you've
  cleared in the planner don't block.
- Trees within the road width plus 2.5 m of an NB Road Network centreline are left out everywhere
  (about 450 of them). The tree finder picks up branches hanging over roads, poles and parked trucks
  as trees. Driveways and private lanes aren't in the road data, so trees found on them stay.
- The bar at the bottom shows speed, gear, the road name and posted limit (where the data has one),
  slope, side tilt, heading, trip distance and time, and elevation.
- It's an arcade model, not a simulation: no suspension, sliding or tipping over. The elevation data
  has no water depths, so only the very edge of the water is drivable. Up close the ground is the
  0.5 m aerial photo, so it looks blurry.
- `node scripts/test-drive.mjs` checks drive mode in headless Chrome; `node scripts/test-boat.mjs`
  checks the starting spots and the boat. Model previews: `truck-preview.html?view=front34&model=boat`.

## Planning (edit mode)

Click a property, then **Edit this property**. The planner panel opens on the right.

- **Brush (default):** hold the left button and drag to paint the chosen land use. Size slider or
  [ and ] keys (2 to 60 m). Tick **Eraser** to put land and trees back. Right-drag still rotates.
- **Draw area:** click corners on the map. Click the first corner, press Enter or click Finish to close
  the shape. Types: farmland, pasture, goat forest, poultry and ducks, pond, garden, orchard, managed
  woodlot, clear trees only. Each type sets whether trees inside are removed; you can change that with
  the checkbox. Areas can cross property lines. Livestock areas are drawn with a fence.
- **Structure:** pick a building from the grouped list (homes, farm and livestock, workshops and
  storage, power and water, community and defence), then click to place it. Trees within 3 m of a
  structure are removed.
  - Size: length, width and wall height in metres (about 3 m per floor). Round structures (silo, water
    tank) take a diameter. The roof keeps the catalogue pitch when you resize.
  - Name (optional), shown in the buildings list.
  - Roof: gable, hip, gambrel (barn), single slope (lean-to) or flat. Wall and roof colours.
    **Standard size and colours** resets them.
  - Windows and doors: windows on every floor with a front door, bay doors (garages, workshops, fire
    hall), barn doors on the ends, one door, or none. Optional brick chimney. The front (doors) is
    the long side that faces south at 0 degrees.
  - Buildings sit on a level floor at the highest ground under them, with a concrete foundation down
    to the lowest ground, so they don't sink into slopes.
  - **Solar panels on the roof** covers the south-facing slope (or all of a flat roof) with panels.
  - Ground solar arrays (large 40 x 15 m, small 12 x 5 m, any size): panel rows 2.2 m deep, tilted
    35 degrees, one every 5 m, following the ground. They face south at 0 degrees.
  - Angle: **mouse wheel** (15 degree steps, Shift for 1; Ctrl + wheel zooms the map instead), slider,
    number box (applies as you type, decimals allowed) or Q / E keys (5 degrees, Shift for 1).
    **Line up with lot line** matches the nearest property line; **Match nearest building** copies
    the angle of the closest building, planned or existing.
  - Site check, live while placing: overlaps with planned or existing buildings, water or shoreline,
    crossing a property line, and slopes over 15 % show in red (the preview turns red too). It also
    shows how much the ground drops across the footprint and the distance to the nearest property
    line. It warns only; you can still place there.
  - The panel shows the footprint and, for solar, a rough output: panel area x 200 W/m2, and about
    1,150 kWh a year per kW for New Brunswick. Totals appear under This property and Whole plan.
- **Select:** click something you placed (roofs can be clicked from any angle). Drag a building to
  move it; scroll over it to rotate it. Change its type, size, roof, colours or options, **Duplicate**
  it (the copy goes beside it, same settings) or delete it.
- **Buildings in the plan** lists every planned building; click one to select it and move the view
  to it.
- **Clear all trees on this property** removes every tree inside the lot in one step.
- Figures for the property and the whole plan update as you go.
- Painting and areas go into one 2 m grid, so overlapping strokes are not counted twice.
- Where trees are removed, the aerial photo (which has trees baked into it) is replaced by drawn
  ground: grass, crop rows for farmland, beds for gardens, water for ponds. Types that keep their
  trees (goat forest, woodlot) only get a colour tint.

The plan saves automatically in the browser (localStorage). **Save to file** writes it to a JSON file
you can keep as a backup and load again later. Ctrl+Z undoes.

## Property data (PIDs)

Assessment and sales (`scripts/assessment.mjs`, part of `npm run build`; `--refresh` downloads the
latest file): Service New Brunswick's open Property Assessment Data, matched to the map's PIDs (1,434
of 1,709). The property card shows the assessed value for the last five years with the change, the
yearly tax, the property type and civic address, and market sales since 2009. It has no owner names.
Sales under $1,000 are family, estate or correction transfers, so they are counted but not listed,
and a price recorded twice within 90 days is shown once. Value per acre is shown only for bare
land. Where one assessment covers several PIDs, the card says so.

Property lines come from the Service New Brunswick parcel layer on GeoNB. It has PID, PAN, county,
property map and title status, but no owner names. Per-property figures are in
`public/data/parcels.csv`, which opens in Excel. The figures use the same rules as the farmland
estimate (`scripts/farmland.mjs`). Property lines are for reference and are not a legal survey.

## What it is built from

| Layer | Source | Notes |
|---|---|---|
| Terrain | NRCan HRDEM Mosaic 1 m, bare-earth model (DTM) | LiDAR, heights above sea level (CGVD2013). Mesh uses 2 m spacing near the camera. |
| Ground colour | GeoNB aerial photo basemap | About 0.5 m per pixel. Taken in early spring, so grass is brown. |
| Buildings | GeoNB building footprints (LiDAR-derived, 2018) | Heights and roof shape (gable, hip, flat) estimated from the LiDAR surface model, ignoring trees over the roof, capped at GeoNB's building top and by size (under 40 m�: one storey). Windows are not drawn on these buildings because their use (house, barn, shed) isn't known. Click a building for its ID and location, and flag wrong ones. Roof colour sampled from the photos. Wall colours are not known, so they are assigned from a palette. |
| Trees | LiDAR canopy height (surface model minus terrain) | One tree per canopy peak over 3 m. Conifer or hardwood is guessed from photo colour (leaf-off photos: green means conifer). Tree shapes are generic. |
| Water | GeoNB hydrographic network water bodies | River surface drawn at the LiDAR water level (about 0.45 m). Inside the water polygons, ground is pushed under water only where the LiDAR is at river level or dead flat (open water); raised marsh stays land, since the polygons were traced at high water. |
| Property lines | Service New Brunswick parcels (GeoNB) | 1,709 parcels in the map, 277 on the island. |
| Driveways | OpenStreetMap (highway=service) | 238 mapped driveways and lanes (13 km), drawn as gravel unless tagged paved. Driveways nobody has mapped in OSM still show as grass. |

## Graphics

Pick **Graphics: Low / Medium / High / Ultra** in the panel (the page reloads; your plan is kept).
The frame rate shows next to it. You can also open `http://localhost:8080/?quality=ultra`.

- Sky and light: physical sky model; the same sky lights everything, so colour follows the time of day.
- Roads: real paved surfaces from the NB Road Network: asphalt with yellow dashed centre lines and
  white edge lines on through roads (60 km/h and up, routes), plain asphalt on side streets, gravel
  shoulders, and packed gravel for unpaved roads. The road strips are drawn at every distance, with
  simpler versions far away (painted lines fade out past about 900 m).
- Causeway: the NB Road Network line along the raised causeway at the start of Darlings Island Road
  follows an older alignment, up to 20 m west of the road. `scripts/roads.mjs` moves it onto the
  crest of the embankment found in the LiDAR, which matches the aerial photo.
- Bridges: the Darlings Island Bridge (the one bridge in the road data) gets a level concrete deck
  between its banks, with barriers and piers, and you can drive over it. The old covered bridge beside
  it isn't in any of the data; its size and position are fitted to its roof in the LiDAR
  (`public/data/bridges.json`). The wall and roof colours are a guess.
- Green marsh (on by default, checkbox in the panel): the aerial photos were taken in spring flood,
  so mapped wetland shows as brown dead grass and grey flood water. It is recoloured in summer greens,
  keeping the photo's light and dark pattern.
- Beaches (on by default, checkbox): low, gently sloping open shoreline next to wide water is painted
  as sand, with no grass on it. Found in `scripts/groundinfo.mjs` (land class 9): 0 to 1.5 m above the
  water, within 16 m of it, slope under 12 %, no LiDAR canopy, not wetland, yard or road, and facing a
  bay or channel at least about 80 m across (so marsh pools don't count). About 5 ha, mostly on points
  and the spit at the south end of the bay. It is a guess from the terrain shape, not mapped beach.
- Ground: close up, the photo is mixed with detail textures (grass, meadow, forest floor, dirt,
  gravel, rock) chosen from the land class, plus shading from the terrain.
- Grass: blades near the camera on open ground, coloured from the photo, moving in the wind. The Grass
  checkbox turns it off (faster on slow machines); the choice is remembered.
- Trees: layered spruce/fir and leafy hardwoods near the camera, simpler shapes further out, gentle sway.
- Houses: siding, shingles and windows. Water: reflections, slow ripples, lighter shallows.
- Low turns off detail textures, grass and HD photos. Ultra draws grass and detailed trees further out.

## Rebuilding the data

The processed files in `public/data` are already built and committed, so `public/` is a complete
static site. `vercel.json` tells Vercel to serve it as is and skip `npm run build`, which needs the
local `cache/` downloads. To regenerate them (about
402 MB is cached in `cache/`):

```powershell
npm run fetch   # download elevation, photos (normal and HD), footprints, water bodies, ground textures
npm run build   # produce public/data, the farmland estimate, per-property figures, roads.json and ground.png
```

The area is set in `scripts/config.mjs` (`BBOX_WGS` and `PAD`). Larger areas need more memory and
make the viewer slower.

## Known limits

- Houses are simplified shapes, not detailed models. Small sheds and odd footprints get flat roofs.
- Some tree positions are wrong where the LiDAR picked up power lines, hedges or tall shrubs.
- Some areas of the river show colour patches and faint straight edges where photos from different
  flights or LiDAR surveys meet.

## Licences

- Elevation: Natural Resources Canada, Open Government Licence - Canada.
- Aerial photos, building footprints, roads (NBRN), water bodies, land cover and property maps:
  Government of New Brunswick (GeoNB / Service New Brunswick), Open Government Licence - New Brunswick
  (https://www.gnb.ca/en/campaign/geonb/open-government-license.html). Publishing and commercial use
  are allowed with the attribution shown in the viewer.
- Ground textures: ambientCG (ambientcg.com), CC0. Water normal map: three.js examples, MIT.
- three.js: MIT licence.
- Driveways: © OpenStreetMap contributors, Open Database Licence (openstreetmap.org/copyright).
