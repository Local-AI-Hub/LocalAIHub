# Shot board and animatic

Open **Shot board** on a video timeline. Add cards manually, append JSON with a scenes array, or browse saved pipeline outputs. Import media through the bin. Choose the order and target frames, write a narration line, add references and select a candidate picture. Optional audio from the bin is linked to the cut. Script text stays on the card. Shorter narration leaves room at the end and longer narration must be shortened or the shot extended.

Audition renders the selected take and narration for up to 30 seconds. Still images hold for the entire shot. For video, require exact length, trim a longer take starting at frame zero, retime between 0.25× and 4×, or freeze frame zero. Approve each new shot. Save the board to retain work in progress or append all unplaced shots to the main picture track.

After placement, choose another take, approve and use **Replace on timeline**. This preserves the existing clip ID and current cut length. It resets source in-point and speed according to the chosen policy. Ordering, narration audio and timing of placed cards are fixed on the board. Timeline edits do not rewrite cards. Deleted, converted or externally replaced placements cannot be automatically reconciled. Undo restores the previous project and board together.

## MCP

Use hub_editor_update with projectId, revision, action shotBoard and a board object. Read shotBoard and media from the project. Supply board.cards as a full ordered array or omit it for the saved cards.

- mode save accepts cards and/or plan.scenes. Each card takes title, frames, narration, references (media IDs), voice (optional audio ID), takes (picture IDs), selected (take ID), approved (boolean) and fit (exact, trim, retime or freeze). Omit id on new cards and preserve the returned IDs thereafter.
- mode audition takes shotId and returns the preview without saving.
- mode build appends approved new shots. mode replace takes shotId and changes one placed shot.

Run node scripts/verify-shot-board.js to check persistence, timing, rendered cuts and portability.
