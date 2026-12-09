# Third-party assets — provenance and licences

All third-party assets in this folder are **CC0 1.0 Universal (public domain)**:
free for commercial use, modification and redistribution, no attribution required.
Credits are given voluntarily. All other art, geometry, audio and code in
EXTREME STUNT DRIVER is original/procedural.

## Vehicle — `assets/cars/sport02/`
| Item | Detail |
|---|---|
| Source | "Red Sports Car" — https://mint.gg/free-3d-models/red-sports-car |
| Creator | Mint (mint.gg); model generated with Mint Modeler, CC0 applied by the maker |
| Licence | CC0 1.0 — https://creativecommons.org/publicdomain/zero/1.0/ (stated on the asset page: "Every model in this library is dedicated to the public domain under CC0 1.0 Universal", and in its schema.org `license` field) |
| Downloaded | 2026-12-06, GLB 1,853,660 bytes, SHA-256 `7d309c027e6d9a1f1de2935a951bce54247a68aa2a00c4b41a831c297f43ae00` |
| Original | 1 mesh, 1 PBR material, baked texture atlas, no brand markings |
| Modifications | Scaled to 4.45 m; wheels cut into 4 separate meshes; geometry quantised (19,408 triangles); textures downscaled (colour 1024², normal/MR 512²) (`tools/assets/build-car.py`); windows re-shaded as tinted glass and a new roughness/metalness/clear-coat map derived from the atlas (`tools/assets/car-materials.py`) |

## Garage vehicles (Stage C2) — `assets/cars/{dune,kaze,riot,hornet,nocturne}/`
All five come from the Mint free library (same creator/licence as `sport02`). Licence verified on each
model page on 2026-12-07: the file-facts table reads "License: CC0 1.0 Universal" and the page's schema.org
`license` field is `https://creativecommons.org/publicdomain/zero/1.0/`. No brand names, logos or markings.

| Game car | Folder | Source model (page) | Source GLB bytes | SHA-256 of source GLB |
|---|---|---|---|---|
| DUNE RUNNER | `dune/` | "Blue Rally Hatchback" — https://mint.gg/free-3d-models/blue-rally-hatchback | 1,926,460 | `2fe66039150f9ecd3d5d4d399ae1dd181fe3b05e5775837cf111936549ea3c7c` |
| KAZE DS | `kaze/` | "Orange Drift Car" — https://mint.gg/free-3d-models/orange-drift-car | 1,903,248 | `bac697d5cefc57cd007dbf6fe82416bba2881183cf497100161608061db11062` |
| RIOT V8 | `riot/` | "Drag Racing Muscle Car" — https://mint.gg/free-3d-models/drag-racing-muscle-car | 2,262,904 | `46e2184b1eac1c074518725731d3d91fbaf3f71c6c729b91d401289fbf322681` |
| HORNET GT-S | `hornet/` | "1990s Tuner Coupe" — https://mint.gg/free-3d-models/1990s-tuner-coupe | 1,946,996 | `4f8795e45a4b268aa040fbe0890b4b78e14be8ec601c79cb5f366c64ff8f22b7` |
| NOCTURNE X | `nocturne/` | "Black Sports Car" — https://mint.gg/free-3d-models/black-sports-car | 1,894,204 | `2f9f990db1351bc21519f8dee87d0cc664bc639cd63680a6594b8a562f9f0c03` |

Modifications (`tools/assets/build-car-auto.py` then `tools/assets/car-materials.py <dir> 256`): scaled to
4.45 m, nose to +z, ground at y=0; wheels measured from the mesh (tread-ring fit; manual axle overrides for
dune/kaze/riot recorded in the build commands below) and cut into 4 spinning meshes; geometry quantised
(no decimation — ~19.5k triangles each); textures re-encoded to colour 512², normal 256², metal/rough 256²;
windows re-shaded as tinted glass. Re-colours: KAZE orange → green (`--hue 115`), HORNET blue → yellow
(`--hue 200 --lift 1.18`); tail lamps keep their original colour.

```
build-car-auto.py blue-rally-hatchback.glb dune --tex 512 --wheels "-1.471,0.38,0.38;1.33,0.375,0.375"
build-car-auto.py orange-drift-car.glb kaze --tex 512 --hue 115 --wheels "-1.30,0.335,0.335;1.309,0.343,0.335"
build-car-auto.py drag-racing-muscle-car.glb riot --tex 512 --wheels "-1.161,0.418,0.418;1.385,0.31,0.31"
build-car-auto.py 1990s-tuner-coupe.glb hornet --tex 512 --hue 200 --lift 1.18
build-car-auto.py black-sports-car.glb nocturne --tex 512
```
Source GLBs are kept outside the game archive.

## Textures — `assets/textures/`
Source: Poly Haven (https://polyhaven.com/license — "All assets … are licensed as CC0").
Downloaded 2026-12-06 at 1k; colour-graded to the desert HDRI (desaturated, albedo-matched, asphalt cracks softened) and re-encoded to 1024²/512² JPEG (`tools/assets/build-textures.py`).

| File | Poly Haven asset | Author(s) |
|---|---|---|
| `asphalt_col.jpg`, `asphalt_nrm.jpg` | asphalt_02 — https://polyhaven.com/a/asphalt_02 | Rob Tuytel |
| `sand_col.jpg`, `sand_nrm.jpg` | gravelly_sand — https://polyhaven.com/a/gravelly_sand | Dario Barresi |
| `rock_col.jpg`, `rock_nrm.jpg` | rock_face — https://polyhaven.com/a/rock_face | Greg Zaal (photography), Dario Barresi (processing) |

## Sky / image-based lighting — `assets/env/`
| Item | Detail |
|---|---|
| Source | "Rustig Koppie (Pure Sky)" — https://polyhaven.com/a/rustig_koppie_puresky |
| Authors | Greg Zaal (original), Jarod Guest (sky edits) |
| Licence | CC0 1.0 — https://polyhaven.com/license |
| Downloaded | 2026-12-06, 4k HDR (15,257,521 bytes; kept outside the archive) |
| Modifications | Rotated to the game's sun azimuth; ACES tone-mapped 2k/1k sRGB backdrops; 512×256 log-encoded HDR for lighting with the sun clamped and a synthesised sand-coloured lower hemisphere (`tools/assets/build-hdri.py`) |

## V2 additions
- `assets/cars/thumbs/atlas.jpg` — garage thumbnails rendered from this project's own
  CC0 car models (tools/thumb.html: three.js + project sky lighting); a derivative of
  project assets only, no third-party content added.
