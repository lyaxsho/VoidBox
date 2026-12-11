# VoidBox desktop polish

## Brief

VoidBox helps people upload, organise, and share files and notes. The desktop reference is the approved Obsidian vault canvas. Use the existing brand assets and actual storage options. This pass focuses on the desktop app and preserves the current phone composition.

## Concept

| Direction | Signature | Originality | Fit | Feasibility | Portability |
| --- | --- | ---: | ---: | ---: | ---: |
| Obsidian vault | The file stack slides apart as visitors approach Upload or Notes. | 4 | 5 | 5 | 2 |
| Filing ledger | Expiry, storage, and file type align along one ruled index. | 3 | 4 | 5 | 4 |
| Transfer desk | A drop lands on a work surface and moves into a queue. | 3 | 4 | 4 | 4 |

Keep the approved vault. The split hero frames an actual file stack, the navigation stays fixed like a rail, and the stack responds to the next action. The motion verb is slide and settle. The frame to share is the large serif headline opposite the file stack.

## System

- Ground #000000, ink #FFFFFF, muted #A3A3A3, surface #171717, line #2B2B2B, and reflected highlight #DCD8FF.
- Playfair Display for headlines and Inter for controls. Set desktop display type on a fluid scale with tight tracking. Keep file metadata legible below body size.
- Align Home, My Drops, Upload, and Preview to the content edge beside the fixed rail. Use pill actions and rounded glass panels.
- Prefer shorter transitions for controls and one slow motion for the Home stack. Pause it offscreen and respect reduced motion.
- Keep Vite, React, Tailwind, and the existing Framer Motion runtime. Reuse their primitives and keep PDF.js on its own lazy route.

```text
Home        [rail]  [headline and actions] [file stack]
                    [storage and expiry facts         ]
My Drops    [rail]  [title and search                 ]
                    [file table                       ]
Upload      [rail]  [drop target and queue] [settings]
Preview     [rail]  [file viewer          ] [details ]
```

The file stack uses VoidBox’s upload and notes actions to pick which card moves. The accent reads as reflected light on the approved glass surfaces.
