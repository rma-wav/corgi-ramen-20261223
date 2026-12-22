# Corgi Astronaut Slurping Ramen in Zero Gravity

[![make.fun bounty](https://img.shields.io/badge/make.fun-u--anhtan7d123--corgi--astronaut--slurping--ramen--in--zero--f73bc4e8-blue)](https://make.fun/bounty/u-anhtan7d123-corgi-astronaut-slurping-ramen-in-zero-f73bc4e8)
[![GitHub repo](https://img.shields.io/badge/github-rma--wav%2Fcorgi--ramen--20261223-black)](https://github.com/rma-wav/corgi-ramen-20261223)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

One original picture, drawn entirely from code: a cheerful corgi in a tiny
white astronaut suit floats in zero gravity beside a round window overlooking
Earth, slurping instant ramen with chopsticks while noodle strands loop
through the air into its mouth. A halved egg, a narutomaki slice, and broth
droplets drift nearby.

![Corgi astronaut slurping ramen](entry.png)

## How it works

`main.ts` is a single dependency-free Node program:

- A signed-distance-field rasterizer (circles, rotated ellipses, capsules,
  rounded boxes, bezier noodle strands) paints a 1024×1024 framebuffer with
  anti-aliased cartoon outlines.
- A hand-written PNG encoder (CRC32 + `node:zlib` deflate) writes the result.
- No downloads, no image model, no assets. A seeded PRNG places the stars, so
  the output is fully deterministic — same bytes on every run.

## Run

Requires Node.js 22.18+ (native TypeScript type stripping) or newer.

```bash
node main.ts
# writes entry.png and output.png to $MAKEFUN_OUTPUT_DIR (default /output)

MAKEFUN_OUTPUT_DIR=./out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
