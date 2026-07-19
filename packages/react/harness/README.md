# Bridge harness — mock console

`mock-console.html` is a standalone page that speaks the **console half** of the preview
postMessage protocol, for developing and demonstrating `<PlenaryBridge>` without the real console.

It is the reference implementation the console's page-builder effort mirrors on its side.

## Use

1. Mount the bridge in a page of your site, allowing this harness's origin:

   ```tsx
   import { PlenaryBridge } from "@plenary/react/bridge";

   export default function Preview() {
     return <PlenaryBridge editorOrigins={["http://localhost:5500"]}>{/* normal page */}</PlenaryBridge>;
   }
   ```

2. Serve `mock-console.html` from that allowed origin (e.g. `npx serve packages/react/harness`).
3. Open it, enter your preview page's URL, and click **Load iframe**.

The harness then runs the handshake (`hello` → `init`), receives the `manifest` (rendered as a
palette), pushes a `render` of a sample document, and logs `select`/`hover` as you click and hover
nodes in the preview. **Patch selected** and **Highlight selected** exercise the remaining messages.

The protocol these two sides speak is verified headlessly in `test/bridge.test.tsx`.
