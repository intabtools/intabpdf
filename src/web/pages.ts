import { getAvailableTools } from '../tools/registry';

export const origin = 'https://intabpdf.pages.dev';

const product = { name: 'InTabPDF', alternateName: 'InTab PDF' };
// Keep the publisher independent of the app. Its website is pending verification.
const organization = {
  '@type': 'Organization',
  '@id': origin + '/#publisher',
  name: 'InTab Tools',
  alternateName: 'InTabTools',
};
const publisher = { '@id': organization['@id'] };

type Copy = { title?: string; heading: string; description: string; hint?: string };

export const toolCopy: Record<string, Copy> = {
  compress: {
    title: 'Compress PDF to a target size in KB or MB',
    heading: 'Compress PDF',
    hint: 'Set a size target. Keep text or convert pages to images.',
    description:
      'Reduce PDF file size on your device. Set a target in KB or MB, preserve text or convert pages to images. Some files may exceed the target.',
  },
  merge: {
    title: 'Merge PDF files without uploading',
    heading: 'Merge PDF files',
    hint: 'Combine several PDFs into one. Arrange the files in reading order.',
    description:
      'Combine PDF files in your browser. Arrange them in order, choose whether to keep bookmarks and save one PDF without uploading your documents.',
  },
  split: {
    title: 'Split PDF files and extract pages',
    heading: 'Split PDF',
    hint: 'Choose page ranges or make a separate PDF for each page.',
    description:
      'Split a PDF into individual pages or extract chapters by page range. Download a ZIP of separate PDFs without uploading your document.',
  },
  reorder: {
    title: 'Rearrange and reorder PDF pages',
    heading: 'Reorder PDF pages',
    hint: 'Move pages into reading order or reverse the whole document.',
    description:
      'Rearrange PDF pages with thumbnails or reverse the page order. Fix an out-of-order scan and save a new PDF on your device.',
  },
  rotate: {
    title: 'Rotate PDF pages and save a copy',
    heading: 'Rotate PDF pages',
    hint: 'Turn all pages or select a range to correct sideways scans.',
    description:
      'Rotate selected pages or entire PDFs clockwise or counterclockwise. Correct sideways scans in multiple files without uploading them.',
  },
  'remove-pages': {
    title: 'Delete pages from a PDF',
    heading: 'Remove PDF pages',
    hint: 'Select unwanted pages and save the remaining pages as a copy.',
    description:
      'Delete blank, duplicate or unwanted pages from a PDF locally. Select the pages to remove and save the remaining document as a copy.',
  },
  'images-to-pdf': {
    title: 'JPG to PDF – Combine JPG, PNG and WebP images',
    heading: 'Images to PDF',
    hint: 'Arrange JPG, PNG or WebP images in the order you want.',
    description:
      'Convert JPG, PNG and WebP images to a single PDF. Arrange photos or scanned pages and adjust the layout in your browser.',
  },
  'text-to-pdf': {
    title: 'Convert plain text or TXT files to PDF',
    heading: 'Text to PDF',
    description:
      'Turn plain text or a TXT file into a PDF on your device. Adjust page size, font and margins for notes, code or logs.',
  },
  'pdf-to-images': {
    title: 'PDF to JPG or PNG – Convert pages to images',
    heading: 'PDF to images',
    hint: 'Choose pages to export as PNG or JPEG images.',
    description:
      'Convert PDF pages to JPG or PNG on your device. Choose a page range and resolution, then download a single image or a ZIP file.',
  },
  protect: {
    title: 'Protect a PDF with a password',
    heading: 'Password protect PDF',
    hint: 'Choose a password to protect a new copy. Keep it somewhere safe.',
    description:
      'Encrypt a PDF with a password on your device. Save a protected copy without sending your file or password to a server.',
  },
  unlock: {
    title: 'Unlock a PDF with your password',
    heading: 'Unlock PDF',
    hint: 'Enter a password you know to save an unlocked copy.',
    description:
      'Remove password protection from an authorized PDF using its password. Save an unlocked copy locally without uploading the file.',
  },
  sign: {
    title: 'Sign a PDF – Draw, type or add a signature',
    heading: 'Sign PDF',
    hint: 'Draw, type or add an image of your signature to a page.',
    description:
      'Add a visible signature to a PDF in your browser. Draw, type or import a signature image and position it on the page. No certificate signing.',
  },
  'extract-text': {
    title: 'Extract text from PDF and save as TXT',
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
          'Merge, split, compress, sign and convert PDFs for free in your browser. InTabPDF by InTab Tools keeps files on your device. No uploads or sign-up.',
      },
    ],
    [
      '/about',
      {
        heading: 'About InTab Tools and document privacy',
        description:
          'Explore InTabPDF privacy features, the offline PDF reader for Windows, Linux and Android, and the PDF scanner in the Android app.',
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
  const title = (page.title ?? page.heading) + ' | ' + product.name;
  const image = origin + '/intabpdf.png';
  const name = {
    description: page.description,
    'twitter:card': 'summary',
    'twitter:title': title,
    'twitter:description': page.description,
    'twitter:image': image,
    'twitter:image:alt': product.name + ' logo',
  };
  const property = {
    'og:type': 'website',
    'og:site_name': product.name,
    'og:url': url,
    'og:title': title,
    'og:description': page.description,
    'og:image': image,
    'og:image:alt': product.name + ' logo',
  };
  const graph: object[] = [
    { '@type': 'WebPage', url, name: title, description: page.description, publisher },
  ];
  if (path === '/') {
    graph.push(
      { '@type': 'WebSite', '@id': origin + '/#website', ...product, url, publisher },
      {
        '@type': 'WebApplication',
        '@id': origin + '/#application',
        ...product,
        url,
        publisher,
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
  graph.push(organization);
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
