// Keep this copy in the lazy tool page. Home only needs the catalog and page metadata.
export interface ToolGuide {
  steps: string[];
  questions: [string, string][];
}

export const toolGuides: Record<string, ToolGuide> = {
  'images-to-pdf': {
    steps: [
      'Choose the JPG, PNG or WebP images you want in one PDF.',
      'Arrange them in reading order. Rotate sideways photos or crop the edges of a scan.',
      'Choose A4 for uniform pages or keep the image proportions. Create and download the PDF.',
    ],
    questions: [
      ['Can I combine JPG and PNG files in the PDF creator?', 'Yes. You can mix formats and place each image on its own page. The order of the files sets the page order.'],
      ['Will a photo of a document become searchable?', 'The page contains a picture of the text. You need optical character recognition (OCR) to make the words searchable.'],
    ],
  },
  'text-to-pdf': {
    steps: [
      'Paste plain text into the text box or open a TXT file.',
      'Set the font, page size and margins. Try a monospace font for code or logs.',
      'Check the character warnings, then create and download the PDF.',
    ],
    questions: [
      ['Why do some characters need attention?', 'The built-in PDF fonts support a limited character set. Check the flagged characters before creating your document.'],
      ['Can I keep formatting from a word processor?', 'This tool reads plain text. Set the type size and line spacing here. Tables and embedded pictures need a different workflow.'],
    ],
  },
  merge: {
    steps: [
      'Choose the PDFs to combine. Use Add more files for any missing documents.',
      'Move the files into reading order and decide whether to keep bookmarks or add page numbers.',
      'Merge the files and download the combined PDF. Check where each document starts.',
    ],
    questions: [
      ['Can I merge PDF files without uploading them?', 'Yes. Your browser reads the selected files locally and builds one PDF on your device.'],
      ['How do I move a page within a file?', 'Merge orders entire documents. Use Reorder pages on the combined PDF to move individual pages.'],
    ],
  },
  split: {
    steps: [
      'Choose a PDF and check the total page count.',
      'Enter ranges separated by commas. For example, 1-3, 5 creates one PDF for pages 1 through 3 and another for page 5.',
      'Split the document, download the ZIP and extract the PDFs.',
    ],
    questions: [
      ['How do I split a PDF into individual pages?', 'Turn on One file per page. Each page becomes a separate PDF in the archive.'],
      ['Can I extract a single chapter?', 'Enter just its range, such as 4-8. Count from the first page of the file, including covers and unnumbered pages.'],
    ],
  },
  reorder: {
    steps: [
      'Choose the PDF and find the misplaced pages in the thumbnails.',
      'Move pages earlier or later. For a backwards scan, use Reverse all pages.',
      'Review the new sequence, apply the order and download the PDF.',
    ],
    questions: [
      ['Can I rearrange pages without dragging?', 'Use the move buttons on each page to shift it one position at a time.'],
      ['Will printed page numbers change?', 'Numbers printed on a page move with that page. Reordering leaves the original page content in place.'],
    ],
  },
  rotate: {
    steps: [
      'Choose one or more PDFs and set the direction of the quarter turn.',
      'For selected pages, turn off Rotate every page and enter page numbers or ranges, such as 1-3, 5.',
      'Rotate the pages and download the result. Check that the corrected pages read upright.',
    ],
    questions: [
      ['How do I rotate an upside-down page?', 'Rotate it by 90 degrees, then use the saved result for a second turn in the same direction.'],
      ['Can I rotate the same pages in several PDFs?', 'Yes. The page selection is checked for each file. If the files have different lengths, check that every selected page exists.'],
    ],
  },
  'combine-pages': {
    steps: [
      'Open one PDF. Choose Crop, adjust the edges and apply the crop.',
      'Choose Crop & add another page. Keep the full original or remove it from the output after checking the crop.',
      'Arrange the regions if needed. Choose Preview to check the result, then Save PDF.',
    ],
    questions: [
      ['How is this different from Merge?', 'Merge joins files. Combine Pages places content from one PDF on printable sheets.'],
      ['Can I reuse part of a page?', 'Yes. Find saved crops under each source page, or duplicate a region on a sheet. Hidden content may remain recoverable. Cropping is not secure redaction.'],
    ],
  },
  crop: {
    steps: [
      'Choose a PDF and the pages to edit. Use page numbers or ranges such as 2, 4-6.',
      'Drag the handles, enter margins or choose a half-page preset. Drag inside the selection to move it.',
      'Choose the paper size, preview the result and select Crop PDF. Save the new file separately.',
    ],
    questions: [
      ['Does cropping remove sensitive information?', 'No. Cropped content may remain recoverable. Use a secure redaction tool for confidential information.'],
      ['Can I keep the original paper size?', 'Yes. Keep paper size leaves blank space outside the crop. Fit to crop makes the page smaller. Some PDFs can only be cropped safely with Fit to crop.'],
    ],
  },
  'remove-pages': {
    steps: [
      'Choose the PDF and count pages from the start of the file.',
      'Enter the page numbers to delete. For example, 2, 4-6 removes four pages.',
      'Review the selection, confirm removal and download the shortened copy.',
    ],
    questions: [
      ['Does this detect blank pages automatically?', 'You choose which pages to delete. Check faint scans before removing anything that looks blank.'],
      ['Can I remove the last remaining page?', 'Keep at least one page. To save only a particular range from a long file, try Split instead.'],
    ],
  },
  compress: {
    steps: [
      'Choose your PDFs. Start with Preserve text if people need to search or copy words.',
      'Choose a preset or select Target size and enter the limit in KB or MB (presets include 100 KB, 200 KB, 500 KB, 1 MB and 2 MB).',
      'Compress the files. Compare the result with the limit and check small print before downloading.',
    ],
    questions: [
      ['Can I compress a PDF to 50 KB, 100 KB or 200 KB?', 'Choose Target size and enter 50, 100 or 200 KB. The result may exceed the target, especially for multi-page documents or files that are already compressed.'],
      ['Can I reduce file size without losing quality?', 'Try High quality first. Recompressing pictures can soften detail. Image-only mode turns each page into a picture and removes text selection. Keep the original.'],
    ],
  },
  protect: {
    steps: [
      'Choose the PDF and enter a document password.',
      'Confirm the password and review the permissions for printing, copying and editing.',
      'Protect the file, download the encrypted copy and test it with the password before sharing.',
    ],
    questions: [
      ['Can InTabPDF recover a forgotten password?', 'No. The password stays on your device. Keep it somewhere safe and retain the original PDF.'],
      ['Do permission settings prevent all copying?', 'PDF readers vary in how they enforce permissions. Anyone who can view a page can still capture its contents.'],
    ],
  },
  unlock: {
    steps: [
      'Choose a protected PDF that you have permission to unlock.',
      'Enter the password for that document and run Unlock.',
      'Download the unlocked copy. Store it carefully because it can open without a password.',
    ],
    questions: [
      ['Can I remove protection without knowing the password?', 'This tool needs a valid password. If you have lost it, request a new copy from the document owner.'],
      ['Why might a password fail?', 'Check capitalization and spaces. Some encryption methods and document restrictions are unsupported even with a valid opening password.'],
    ],
  },
  sign: {
    steps: [
      'Choose the PDF and draw your signature, type it or import a signature image.',
      'Choose the page, position the signature and add the date if needed.',
      'Check the placement, apply the signature and download the signed copy.',
    ],
    questions: [
      ['Does this add a digital certificate?', 'It places a visible signature on the page. It does not verify identity or provide a cryptographic seal.'],
      ['How can I avoid covering the text?', 'Check the target page and adjust the signature size and position in the preview. Leave room for the date if you include it.'],
    ],
  },
  'pdf-to-images': {
    steps: [
      'Choose the PDF and select PNG for sharp text or JPEG for smaller photo files.',
      'Select the pages and resolution. Higher resolution uses more memory.',
      'Convert the pages and download the image or ZIP archive.',
    ],
    questions: [
      ['How do I convert one PDF page to JPG?', 'Choose JPEG and enter just the page number. A single page from one file downloads as a JPG.'],
      ['Can I extract the original photos?', 'This tool renders whole pages as pictures, including any text and margins. It does not extract embedded image files.'],
    ],
  },
  'extract-text': {
    steps: [
      'Choose a PDF with selectable text.',
      'Decide whether to keep line breaks. Extract the text and review the reading order.',
      'Copy the text or download a TXT file. Multiple PDFs produce a ZIP archive.',
    ],
    questions: [
      ['Why did my scanned PDF produce no text?', 'A scan may contain only images. Run OCR first to create a text layer that can be extracted.'],
      ['Will columns and tables stay aligned?', 'Plain text loses page layout. Check column order, line breaks and numbers against the original before reusing them.'],
    ],
  },
};
