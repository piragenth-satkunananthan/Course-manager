# Azure turns class photos into text; the AI on NVIDIA still reads only text

**Status:** Accepted by the product owner on 2026-12-25 (P1–P6 of [class-photos.md](../designs/class-photos.md), #140).

The AI models on NVIDIA (ADR-0004) could read photos themselves, but NVIDIA has refused every image since at least 2026-12-19. In the test of 2026-12-25 ([class-photo-test.md](../class-photo-test.md)) Azure Document Intelligence turned the made-up photos into text, and two of the three AI models then found 90 of 90 dated items.

## Decision

- **Azure Document Intelligence**, model `prebuilt-layout`, on its **free plan (F0) in Central India**, turns photos and scanned PDFs from a Class Group into text. The text goes the way of any Class File.
- **Only from Class Groups the Student switched on**, one switch per group, off at first, after the pinned notice names Azure and photos.
- **The main VM's managed identity** may use that one resource. No Azure key is stored.
- **Weekly classes from a photo are never applied by themselves.** Dated items aren't either, until the Student has checked 10 real photos and allows it.
- The result is deleted at Azure as soon as it is read. A photo with nothing in it is erased here at once.

## Considered options

- **Wait for NVIDIA:** no date is known. If its image service returns, the same test decides whether Azure is still needed.
- **Tesseract on the VM:** free and private, and small enough, but it found nothing in a dark screenshot and misread course codes in a photo of a screen.
- **Google Gemini's free plan:** people at Google may read what is sent, and its terms say not to send personal information.
- **Other paid services:** a new account and a cost, for something Azure does for free.

## Consequences

- Photos from the switched-on groups go to a second company, Microsoft, before anyone can know what they show.
- 500 pages a month, 4 MB a file and 2 pages of a PDF are the limits. The app stops at 450 pages and never moves to a paid plan by itself.
- If Azure or the free amount is gone, photos are listed as "couldn't read", as before.
