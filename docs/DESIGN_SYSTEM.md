# Design System

Premium, minimal, professional creative tool. Not a chatbot dashboard, generic SaaS admin, AI playground, or canvas demo.

## Colors
| Element | Value |
|---|---|
| App background | `#111111` |
| Canvas surface | `#FFFFFF` |
| Primary accent | `#6366F1` |
| Success | `#22C55E` |
| Primary text | `#FFFFFF` |
| Secondary text | muted neutral gray |
| Borders | subtle dark gray |

## Layout
- **Header:** logo, document name, save status, undo, redo, export, account
- **Left sidebar:** select tool, shapes, text, other tools, layers access/list
- **Center:** canvas, zoom controls, navigation, selection/manipulation; canvas centered
- **Right panel:** contextual — document props when nothing selected; object props when selected (position, width, height, rotation, fill, stroke, opacity, corner radius, typography)

## Voice bar
Prominent but non-dominating floating bar: mic button, listening indicator, waveform, transcript, processing indicator, execution feedback.

## Crisp, not template-like (2026-12-06 polish)
Rules that keep the app looking like professional software (Figma, Linear) rather than a generated template:
- **Accent is a signal, not decoration.** `#6366F1` only for selection (canvas handles, the selected layer, the chosen preset), focus rings, links and the live mic. Never for big filled buttons or segmented controls.
- **Primary action = white button** (`bg-fg text-app`, `rounded-md`, `h-8`, 13 px medium): Export, Sign in, Apply, Upload. One per view.
- **Segmented controls and toggles are neutral**: the chosen option is `bg-hover text-fg`; the active tool is the same.
- **Section headings are sentence case**, 12 px medium, muted (`Typography`, not `TYPOGRAPHY`).
- **Surfaces:** hairline `border-line` edges; radius 6 px for controls and 8 px for panels and dialogs (no `rounded-xl`); shadows only on floating layers (menus, popovers, dialogs, the voice bar: `shadow-lg shadow-black/30`); no blur, no gradients, no glows.
- **The brand mark is monochrome** (`components/ui/Logo.tsx`): a white tile with three voice bars, plus the wordmark.
- **Copy:** short, plain labels; no exclamation marks, no promises of features that aren't there.

## Interaction
Subtle borders, consistent spacing, rounded panels, clear hierarchy, smooth transitions, restrained accent, minimal icons, clear hover/active states. Avoid heavy gradients, effects, distracting animation. Canvas stays the focus.
