# Bowl Sowl stall banner

Size: 4.5 ft × 2.5 ft (54 × 30 in), landscape. Print files are in `out/`.

The logo is embedded **unchanged**: the original file's bytes are inlined as is.
The layout only sets its size and position.

To rebuild with your original high-resolution logo (PNG/JPG/SVG, or a JSON file
that holds the image as a data URL or base64):

    node banner/build-banner.mjs path/to/your-logo.png

Send `out/bowl-sowl-banner.pdf` to the flex printer.
