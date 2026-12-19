# Selecting two of three changes

Two scratch homes on one Mac (loopback only), running the debug kernel and seed at 582babc.
Robin proposed a replacement portable chart, a move and a heading change. River already had exact approval to publish that original.
Native Review → Reject on the order → Propose selection opened a second immutable draft.
The original authorization failed for the new ID. After comparing the complete module and document, the host granted that ID via the local API.
River chose Publish for everyone in the scratch window. Both processes stopped and reopened on the same homes.

[Review and result](selected.jpg) · [Awaiting approval](pending.jpg) · [Compact after restart](final-a.jpg) · [Grouped after restart](final-b.jpg)

Run the focused checks with:

    node --test brain/test/{connections,connections-live,portable,shared-selection}.test.ts
    npm --prefix brain run typecheck

Receipt from the isolated run:

    drafts 2
    PASS: selected chart and heading, original order. Original approval rejected.
    Approved new exact draft after comparing complete program and document.
    PASS a compact 2 {'layout': 'reading', 'title': 'Orchard notes', 'sections': [{'kind': 'text', 'title': 'Picking schedule', 'text': 'Start with the early pears.'}, {'kind': 'text', 'title': 'Packing', 'text': 'Keep fruit in a single layer.'}]}
    PASS b grouped 2 {'layout': 'reading', 'title': 'Orchard notes', 'sections': [{'kind': 'text', 'title': 'Picking schedule', 'text': 'Start with the early pears.'}, {'kind': 'text', 'title': 'Packing', 'text': 'Keep fruit in a single layer.'}]}
    ℹ tests 67
    ℹ suites 0
    ℹ pass 67
    ℹ fail 0
    ℹ cancelled 0
    ℹ skipped 0
    ℹ todo 0
    ℹ duration_ms 14518.809625
