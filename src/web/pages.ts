import { getAvailableTools } from '../tools/registry';

export const origin = 'https://intabpdf.pages.dev';

type Copy = { heading: string; description: string; hint?: string };

export const toolCopy: Record<string, Copy> = {
  compress: {
    heading: 'Compress PDF',
    hint: 'Set a size target. Keep text or convert pages to images.',
    description:
      'Compress PDFs locally toward a file size target. Preserve text or turn pages into color, grayscale or 1-bit images. Some files may exceed the target.',
  },
  merge: {
    heading: 'Merge PDF files',
    hint: 'Combine several PDFs into one. Arrange the files in reading order.',
    description:
      'Combine PDF files in your browser. Arrange them in order, choose whether to keep bookmarks and save one PDF without uploading your documents.',
  },
  split: {
    heading: 'Split PDF',
    hint: 'Choose page ranges or make a separate PDF for each page.',
    description:
      'Split a PDF by page range or save each page separately. Extract chapters or individual sheets locally and download the results.',
  },
  reorder: {
    heading: 'Reorder PDF pages',
    hint: 'Move pages into reading order or reverse the whole document.',
    description:
      'Rearrange PDF pages with thumbnails or reverse the page order. Fix an out-of-order scan and save a new PDF on your device.',
  },
  rotate: {
    heading: 'Rotate PDF pages',
    hint: 'Turn all pages or select a range to correct sideways scans.',
    description:
      'Rotate selected pages or entire PDFs clockwise or counterclockwise. Correct sideways scans in multiple files without uploading them.',
  },
  'remove-pages': {
    heading: 'Remove PDF pages',
    hint: 'Select unwanted pages and save the remaining pages as a copy.',
    description:
      'Delete blank, duplicate or unwanted pages from a PDF locally. Select the pages to remove and save the remaining document as a copy.',
  },
  'images-to-pdf': {
    heading: 'Images to PDF',
    hint: 'Arrange JPG, PNG or WebP images in the order you want.',
    description:
      'Convert JPG, PNG and WebP images to a single PDF. Arrange photos or scanned pages and adjust the layout in your browser.',
  },
  'text-to-pdf': {
    heading: 'Text to PDF',
    description:
      'Turn plain text or a TXT file into a PDF on your device. Adjust page size, font and margins for notes, code or logs.',
  },
  'pdf-to-images': {
    heading: 'PDF to images',
    hint: 'Choose pages to export as PNG or JPEG images.',
    description:
      'Save PDF pages as PNG or JPEG images. Select a page range and resolution to export slides, illustrations or scanned pages locally.',
  },
  protect: {
    heading: 'Password protect PDF',
    hint: 'Choose a password to protect a new copy. Keep it somewhere safe.',
    description:
      'Encrypt a PDF with a password on your device. Save a protected copy without sending your file or password to a server.',
  },
  unlock: {
    heading: 'Unlock PDF',
    hint: 'Enter a password you know to save an unlocked copy.',
    description:
      'Remove password protection from an authorized PDF using its password. Save an unlocked copy locally without uploading the file.',
  },
  sign: {
    heading: 'Sign PDF',
    hint: 'Draw, type or add an image of your signature to a page.',
    description:
      'Add a visible signature to a PDF in your browser. Draw, type or import a signature image and position it on the page. No certificate signing.',
  },
  'extract-text': {
    heading: 'Extract text from PDF',
    hint: 'Copy existing text. Image-only scans need OCR first.',
    description:
      'Extract selectable PDF text to copy or save locally. Works with existing text layers. Image-only scans require separate OCR.',
  },
};

export function publicPages() {
  const pages = new Map<string, Copy>([
    [
      '/',
      {
        heading: 'Free PDF tools without uploads',
        description:
          'Merge, split, compress, sign and convert PDFs in your browser for free. InTabPDF is open source and processes files locally without an account.',
      },
    ],
    [
      '/about',
      {
        heading: 'About the tools and document privacy',
        description:
          'Learn how InTabPDF processes documents locally, explore the open-source project and find offline apps for Windows, Linux and Android.',
      },
    ],
  ]);
  for (const tool of getAvailableTools()) {
    const copy = toolCopy[tool.id];
    if (!copy) throw new Error(`Missing public page for ${tool.id}`);
    pages.set('/tool/' + tool.id, copy);
  }
  return pages;
}

export function metadata(path: string, page: Copy) {
  const url = origin + path;
  const title = page.heading + ' | InTabPDF';
  const image = origin + '/intabpdf.png';
  const name = {
    description: page.description,
    'twitter:card': 'summary',
    'twitter:title': title,
    'twitter:description': page.description,
    'twitter:image': image,
    'twitter:image:alt': 'InTabPDF logo',
  };
  const property = {
    'og:type': 'website',
    'og:site_name': 'InTabPDF',
    'og:url': url,
    'og:title': title,
    'og:description': page.description,
    'og:image': image,
    'og:image:alt': 'InTabPDF logo',
  };
  const graph: object[] = [{ '@type': 'WebPage', url, name: title, description: page.description }];
  if (path === '/') {
    graph.push(
      { '@type': 'WebSite', name: 'InTabPDF', url },
      {
        '@type': 'WebApplication',
        name: 'InTabPDF',
        url,
        applicationCategory: 'UtilityApplication',
        operatingSystem: 'Web browser',
        isAccessibleForFree: true,
        license: 'https://opensource.org/licenses/MIT',
        featureList: getAvailableTools().map((tool) => toolCopy[tool.id].heading),
      }
    );
  } else {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'All tools', item: origin + '/' },
        {
          '@type': 'ListItem',
          position: 2,
          name: path === '/about' ? 'About' : page.heading,
          item: url,
        },
      ],
    });
  }
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll(
    '<',
    '\\u003c'
  );
  return { title, url, name, property, json };
}

// Only committed router locations reach this function. Ignore queries, fragments and document state.
export function updateHead(path: string) {
  const page = publicPages().get(path);
  if (!page) return;
  const { title, url, name, property, json } = metadata(path, page);
  document.title = title;
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', url);
  for (const [attribute, tags] of Object.entries({ name, property })) {
    for (const [key, value] of Object.entries(tags)) {
      document.querySelector(`meta[${attribute}="${key}"]`)?.setAttribute('content', value);
    }
  }
  const schema = document.querySelector('script[type="application/ld+json"]');
  if (schema) schema.textContent = json;
}
