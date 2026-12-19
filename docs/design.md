# Queue Flow interface guide

## Review by area

| Area | Entry point | What to check |
| --- | --- | --- |
| Brand and shared controls | `src/theme.css`, `src/components/Ui.tsx`, `public/favicon.svg` | Local Inter and Poppins fonts, compact and reversed branding, keyboard focus, native dialogs and reduced motion |
| Public site | `/`, `src/pages/Marketing.tsx`, `marketingContent.ts`, `Marketing.module.css` | Section navigation, mobile menu, keyboard preview tabs, staff examples and FAQ |
| Employee entry | `/login`, `src/v2/Shell.tsx` | Amplify manages email sign-in, password changes and recovery. Employees keep their existing landing routes. |
| Administration | `/admin/overview`, `/work/services`, `/work/counters`, `/admin/staff`, `/admin/assignments` | Search, filter, page through records and open editors. The overview counts all active records and previews up to five rows per list. Use a service’s QR action for download and print. |
| Service desk | `/staff/counter` | Pause or resume admissions independently of serving existing tickets. The optional staff-only `waitedSeconds` measures time from entry at this counter to the initial call. Older backends omit the metric. |
| Guest | `/s/{publicServiceId}` | Compare counters, join, refresh in the same browser, switch or cancel while waiting and check the called state. |

The operational screens share `src/v2/flow.css`. The employee layout and table controls live in `Workspace.tsx` and `Records.tsx`. The earlier MVP fixture in `LegacyApp.tsx` remains outside the application routes.

## Configuration

Set `VITE_CONTACT_EMAIL` to an approved public inbox at build time to enable mail links. If omitted, visitors can explore the platform or use employee login. No contact form submits data. The Open Graph image uses the existing production domain documented in the [release guide](v2-release.md).

QR export still requires the trusted `custom.publicOrigin` from Amplify outputs. Keep development and production origins separate.

## Photography and examples

The built-in image generation tool produced the two original photographs below. The app serves optimized WebP files locally. The hero uses three CSS masks over the same image. The line icons come from Lucide.

### Prompt for `public/portraits.webp`

> A single landscape 3:2 photographic triptych with three equally wide full bleed, edge-to-edge vertical rectangular panels. Straight edges, no gutters. Each panel is a different studio lifestyle photo, with solid vibrant background, for a virtual queue app. Precisely one adult centered per third of the image. All three people are looking down at their own smartphones with candid happy warm smiles. Frame each from hip to head with generous empty headroom (top 20% pure color), holding phone up near chest so we see the whole phone and hands clearly in the center of each panel. Left third solid rich ocean blue backdrop, young Sri Lankan businesswoman in a cream blazer and white top with long dark wavy hair. Center third solid warm coral red backdrop, handsome South Asian man in his 30s with neatly trimmed beard, short dark hair, glasses and a light blue open-collar oxford shirt, broad smile. Right third solid bright cornflower blue backdrop, cheerful young woman with brown skin and curly dark hair in a high loose bun, golden mustard casual knit sweater. High quality commercial lifestyle photography, natural skin texture and soft bright light. No text, no logos, no graphics, no border, no shapes.

### Prompt for `public/service-center.webp`

> Landscape 3:2 editorial photograph for a premium service center website. A friendly professional young Sri Lankan woman in a navy blazer and white shirt, seated on the right behind a light wood service counter smiling and talking with a customer, a man in a pale blue shirt on left seen from behind over shoulder, holding his mobile phone. Modern bright service center, warm wood, white, subtle blue architectural accents, large windows, blurred greenery, softly defocused colleagues at desks. Authentic candid moment. Soft daylight, realistic skin texture. No visible writing, no signage, no logos, no watermarks.

### Read-only interface previews

The `Administrator`, `Staff`, `idle` and `Customer` WebP pairs under `public/` are Edge screenshots of the actual v2 screens at desktop and phone sizes. They use fictional records supplied by browser request interception during capture. The tab panel loads only static images. To update these assets, capture isolated examples without real customer records, credentials, employee details, QR codes or production links.

