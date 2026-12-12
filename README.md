# Overshoot

Overshoot is a browser-based motion graphics editor for Alight Motion XML projects. Build a composition from text, shapes, and media, adjust its timing on a keyframe timeline, and preview the result on a WebGL 2 canvas.

![Overshoot editing an arc study. Five position keyframes on the timeline trace the path of the selected orange disc.](docs/editor-preview.png)

## Run locally

Use Node.js 22.12 or later, npm, and a browser with WebGL 2 support. From a terminal, clone the repository and start the editor.

```sh
git clone https://github.com/kexlyu24/overshoot.git
cd overshoot
npm ci
npm run build
npm run dev
```

Open the local URL printed by Vite. The initial build compiles the project model and renderer that the web app imports. On subsequent launches, run `npm run dev` from the repository root.

## Animate a text layer

Create a one-second fade to see how the timeline and inspector work together.

1. Click **+ New**. The editor creates a five-second portrait composition with a text layer selected and the playhead at the start.
2. Open **Keyframes** in the timeline, choose **Opacity** from the **Property** menu, and click **Add key**. This records the text at full opacity.
3. Click the one-second mark on the timeline ruler and click **Add key** again. Open the **Inspector** tab and set **Opacity** to **0%**.
4. Drag the playhead back through the first second to preview the fade. To change its pace, select the second keyframe and open **Curve…**.

## Work with existing projects

Choose **Open XML** to import an Alight Motion composition. If an image, video, or audio layer references a file from another device, click the media indicator in the toolbar and relink the original file. The editor includes its effect and shape catalog. Select a layer and open **Inspector → + Add Effect** to browse effects.

Open **Library** to revisit saved projects and manage custom fonts. The library uses IndexedDB and belongs to the current browser profile and site. To move a composition to another device, export its XML and keep the source media alongside it.

## Export

Open **Export** and choose the output that fits your workflow.

| Output | Contents | Browser support |
| --- | --- | --- |
| Project XML | An editable composition with its layers and keyframes | Standard file download |
| PNG | A still of the frame at the playhead | Canvas image export |
| MP4 | A frame-by-frame H.264 render with configurable resolution, frame rate, and bitrate | WebCodecs with an H.264 encoder. Audio export also requires AAC encoding support. |
| WebM | A real-time recording of the canvas during playback | Canvas capture and a WebM-capable MediaRecorder |

## Development

Overshoot uses npm workspaces. Run `npm test` for the Vitest suite, `npm run typecheck` for TypeScript checks, and `npm run build` for a production build. Vite writes the built web app to `apps/web/dist`.

| Workspace | Responsibility |
| --- | --- |
| [`apps/web`](apps/web) | React editor, timeline, layer inspector, project library, and export controls |
| [`packages/am-core`](packages/am-core) | XML parsing and serialization, scene editing, keyframe interpolation, and easing |
| [`packages/am-render`](packages/am-render) | WebGL 2 rendering, layer compositing, and effect execution |

Design notes and the development plan are available in Indonesian. [Architecture](docs/ARCHITECTURE.md) · [Project plan](docs/PLAN.md)

## Contributors

- [@1levia](https://github.com/1levia)
