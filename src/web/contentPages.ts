// Structured static content for SEO guide, compression, download, comparison, and Hindi/Hinglish pilot pages.
// All copy is verified against shipped InTabPDF capabilities — no unsupported features, fake ratings, or invented limits.

export interface ContentTable {
  caption: string;
  headers: string[];
  rows: string[][];
}

export interface ContentSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  ordered?: string[];
  links?: ContentLink[];
  table?: ContentTable;
}

export interface ContentLink {
  label: string;
  to: string;
}

export interface ContentPageSpec {
  path: string;
  lang?: string;
  breadcrumbLabel: string;
  title: string;
  heading: string;
  description: string;
  intro: string;
  cta?: { label: string; to: string };
  note?: string;
  sections: ContentSection[];
  questions?: [string, string][];
  related: ContentLink[];
}

export const CONTENT_PAGES: Record<string, ContentPageSpec> = {
  '/compress-pdf-to-50kb': {
    path: '/compress-pdf-to-50kb',
    breadcrumbLabel: 'Compress PDF to 50 KB',
    title: 'Compress PDF to 50 KB without uploading',
    heading: 'Compress PDF to 50 KB',
    description:
      'Reduce a single-page PDF toward 50 KB locally in your browser. Understand text-preserving vs image-only trade-offs, readability limits, and zero-upload privacy.',
    intro:
      'A 50 KB ceiling is very strict for a PDF. It is usually realistic only for a single clean page, such as a lightweight certificate or plain text sheet. Multi-page or high-resolution scans may not stay readable at 50 KB.',
    cta: { label: 'Open PDF Compressor', to: '/tool/compress' },
    note: 'InTabPDF never uploads your documents. Results depend on page count and content; some files cannot reach 50 KB without losing readability.',
    sections: [
      {
        heading: 'How to try reaching 50 KB locally',
        ordered: [
          'Open the Compress PDF tool and choose your file. Keep a copy of the original document.',
          'Try Preserve text → Target size with 50 KB first if the PDF has selectable text you want to keep.',
          'If a single-page scan stays above 50 KB, switch to Image-only (advanced), test Grayscale or Black & white (1-bit), and lower DPI only as far as small print stays legible.',
          'Download the result, open it at 100% zoom, and verify dates, registration numbers, and stamps before uploading to any portal.',
        ],
      },
      {
        heading: 'PDF vs photo and signature limits',
        paragraphs: [
          'Very small limits such as 20 KB or 30 KB are frequently JPEG photograph or signature limits rather than PDF document limits. Double-check the exact file format requested by the portal before compressing a multi-page PDF below readability.',
        ],
      },
      {
        heading: 'Preserve text vs image-only compression',
        table: {
          caption: 'Compression mode trade-offs',
          headers: ['Mode', 'Searchable text', 'Best for'],
          rows: [
            ['Preserve text (default)', 'Kept selectable', 'Digital PDFs, resumes, and documents with embedded text'],
            ['Image-only (advanced)', 'Removed (pages become images)', 'Heavy single-page scans that will not shrink far enough otherwise'],
          ],
        },
      },
    ],
    questions: [
      ['Can every PDF be compressed to 50 KB?', 'No. Multi-page scans, dense tables, and files that are already compressed often exceed 50 KB even after aggressive reduction.'],
      ['Is it safe to compress identity or certificate PDFs here?', 'Your file is processed inside your browser on your device. It is not sent to a server, and no account or ad tracker is involved.'],
    ],
    related: [
      { label: 'Compress PDF', to: '/tool/compress' },
      { label: 'Compress PDF to 100 KB', to: '/compress-pdf-to-100kb' },
      { label: 'Indian forms PDF guide', to: '/guides/compress-pdf-for-indian-forms' },
      { label: 'Images to PDF', to: '/tool/images-to-pdf' },
    ],
  },

  '/compress-pdf-to-100kb': {
    path: '/compress-pdf-to-100kb',
    breadcrumbLabel: 'Compress PDF to 100 KB',
    title: 'Compress PDF to 100 KB locally without uploading',
    heading: 'Compress PDF to 100 KB',
    description:
      'Reduce PDF file size toward 100 KB on your device. Built for strict single-page forms and certificates with honest text-preserving and image-only guidance.',
    intro:
      '100 KB is one of the most common strict limits for single-page certificates, ID proofs, and online form attachments. InTabPDF lets you enter 100 KB directly as a target size — completely in your browser with no file uploads.',
    cta: { label: 'Compress PDF to 100 KB', to: '/tool/compress' },
    note: 'Some multi-page or already-compressed PDFs may exceed 100 KB. Always inspect fine print after compression and keep your original file.',
    sections: [
      {
        heading: 'Steps to target 100 KB',
        ordered: [
          'Open Compress PDF and add your document (batch compression is also supported).',
          'In Preserve text mode, select Target size and click the built-in 100 KB preset.',
          'Run compression and compare the output size with your portal limit.',
          'If a scanned document stays above 100 KB, try Image-only (advanced) with Target size or Manual DPI/JPEG settings (for example 100–150 DPI or Grayscale). Image-only mode removes selectable text.',
        ],
      },
      {
        heading: 'Why some files stay larger than 100 KB',
        bullets: [
          'Long documents with many pages simply have more text streams, fonts, or image data to fit in 100 KB.',
          'Phone camera photos saved at high resolution carry heavy color detail; cropping excess margins before creating the PDF helps significantly.',
          'Files exported from another compressor may already use strong compression, leaving little room to shrink further.',
        ],
      },
      {
        heading: 'Reproducible compression benchmark notes',
        paragraphs: [
          'Synthetic benchmark fixtures run in InTabPDF verify that text-based PDFs stay tiny with Preserve text enabled, while heavy image-based scans shrink dramatically when downsampled. See our full reproducible benchmark table in docs/seo/compression-benchmarks.md on GitHub; exact savings vary with every real document.',
        ],
      },
    ],
    questions: [
      ['Will a 100 KB PDF still have selectable text?', 'With Preserve text mode, yes. If you switch to Image-only (advanced) to force a heavy scan under 100 KB, each page becomes an image and text selection is removed.'],
      ['Can I compress to 100 KB on Android?', 'Yes. Use your mobile browser on this page, or install the offline InTabPDF Android APK from GitHub Releases.'],
    ],
    related: [
      { label: 'Compress PDF', to: '/tool/compress' },
      { label: 'Compress PDF to 200 KB', to: '/compress-pdf-to-200kb' },
      { label: 'Indian forms PDF guide', to: '/guides/compress-pdf-for-indian-forms' },
      { label: 'Split PDF', to: '/tool/split' },
    ],
  },

  '/compress-pdf-to-200kb': {
    path: '/compress-pdf-to-200kb',
    breadcrumbLabel: 'Compress PDF to 200 KB',
    title: 'Compress PDF to 200 KB without uploading',
    heading: 'Compress PDF to 200 KB',
    description:
      'Shrink certificates, marksheets, and forms toward 200 KB directly on your device. Balance readability and file size with no uploads, ads, or accounts.',
    intro:
      '200 KB is a practical target for many single-page scanned certificates, category documents, and short digital PDFs. It often leaves enough room to keep dates, seals, and small text legible.',
    cta: { label: 'Compress PDF to 200 KB', to: '/tool/compress' },
    note: 'Target-size compression aims under your limit while protecting quality, but cannot guarantee 200 KB for every multi-page PDF.',
    sections: [
      {
        heading: 'Recommended workflow for 200 KB',
        ordered: [
          'Open Compress PDF and select your file.',
          'Start with Preserve text → Target size → 200 KB (built-in preset) to keep embedded text sharp and searchable.',
          'If a high-resolution scan stays slightly over 200 KB, test Image-only (advanced) starting at 150 DPI and lower JPEG quality gradually — or enable Grayscale for black-and-white forms.',
          'Inspect names, roll numbers, signatures, and official stamps before submitting.',
        ],
      },
      {
        heading: 'Tips for multi-page documents',
        bullets: [
          'Remove blank or unnecessary pages first using Remove PDF pages.',
          'If a portal accepts separate files, use Split PDF rather than forcing many pages into one blurry 200 KB PDF.',
          'When scanning paper pages with a phone camera, good daylight and tight cropping reduce file size naturally before compression.',
        ],
      },
    ],
    questions: [
      ['Should I use 150 KB, 200 KB, or 300 KB?', 'Always use the highest size allowed by the portal (for example 200 KB or 300 KB) so text, seals, and stamps stay as clear as possible.'],
      ['Does InTabPDF add a watermark?', 'No. All outputs are watermark-free, ad-free, and require no sign-up.'],
    ],
    related: [
      { label: 'Compress PDF', to: '/tool/compress' },
      { label: 'Compress PDF to 100 KB', to: '/compress-pdf-to-100kb' },
      { label: 'Remove PDF pages', to: '/tool/remove-pages' },
      { label: 'Indian forms PDF guide', to: '/guides/compress-pdf-for-indian-forms' },
    ],
  },

  '/guides/compress-pdf-for-indian-forms': {
    path: '/guides/compress-pdf-for-indian-forms',
    breadcrumbLabel: 'Indian forms PDF guide',
    title: 'Prepare & compress PDFs for Indian exam & application forms',
    heading: 'Prepare PDFs for Indian exam and application forms',
    description:
      'Practical local-only workflow for preparing marksheets, certificates, and ID PDFs for Indian recruitment, exam, admission, and portal uploads.',
    intro:
      'Indian recruitment, entrance exam, banking, university admission, and scholarship portals often enforce strict file-size and format checks. Preparing sensitive documents like marksheets, category certificates, Aadhaar, or PAN copies locally in your browser keeps them off third-party servers.',
    cta: { label: 'Open PDF Compressor', to: '/tool/compress' },
    note: 'InTabPDF is an independent open-source project published by InTab Tools and is not affiliated with UPSC, SSC, NTA, IBPS, SBI, GATE, RRB, DigiLocker, or any government body. Always check your active official notification PDF — exact limits change by cycle.',
    sections: [
      {
        heading: 'PDF certificates vs JPG photographs and signatures',
        paragraphs: [
          'A very common mistake is applying a photograph limit (such as 20 KB–50 KB JPG) to a multi-page PDF certificate, or uploading a PDF where a JPG/JPEG is required. Check the format column of your active notification carefully.',
        ],
        table: {
          caption: 'Typical document categories (always verify your current official notice)',
          headers: ['Document type', 'Common format', 'How InTabPDF helps'],
          rows: [
            ['Supporting certificates, marksheets, DAF, PwD/category docs', 'PDF (limits vary by exam/cycle)', 'Compress PDF with Target size (100 KB, 200 KB, 500 KB, 1 MB) or Merge/Split pages'],
            ['Passport / postcard photo, signature, thumb impression', 'JPG / JPEG (often 10 KB–200 KB; some portals use live photo capture)', 'PDF tools do not replace live capture; convert only when a portal specifically requests PDF'],
            ['Identity / address proofs & bank statements', 'PDF (often password-protected)', 'Unlock with known password or Protect locally without uploading sensitive IDs'],
            ['DigiLocker Drive personal uploads', 'PDF, JPEG, or PNG (portal-defined cap)', 'Combine multi-page phone photos via Images to PDF before saving'],
          ],
        },
      },
      {
        heading: 'Recommended exam-prep workflow on mobile or desktop',
        ordered: [
          'Read the active official notification PDF for your specific exam cycle (UPSC, SSC, IBPS/SBI, NTA NEET/JEE/CUET, GATE, RRB, or state PSC).',
          'If you photographed a paper certificate, combine and crop edges in Images to PDF (or use the camera scanner in the InTabPDF Android app).',
          'Use Rotate pages or Reorder pages if any page is sideways or out of order.',
          'Use Compress PDF with the highest allowed PDF target size so text and official stamps remain crisp.',
          'Check legibility at 100% zoom and keep your original unedited document safe.',
        ],
      },
      {
        heading: 'Why local processing matters for IDs and certificates',
        bullets: [
          'Marksheets, caste/income certificates, PAN, Aadhaar, and bank statements contain sensitive personal data.',
          'InTabPDF processes every file inside your browser on your device — no server uploads, no accounts, no ads, and no cloud retention windows to worry about.',
        ],
      },
      {
        heading: 'Official central and state application portals (verified 2026-12-24)',
        paragraphs: [
          'Always read the active official notification on the portal where you apply. InTabPDF is independent and not affiliated with any portal listed below.',
        ],
        links: [
          { label: 'UPSC Online (upsconline.nic.in)', to: 'https://upsconline.nic.in/' },
          { label: 'SSC (ssc.gov.in)', to: 'https://ssc.gov.in/' },
          { label: 'NTA Exams (exams.nta.ac.in)', to: 'https://exams.nta.ac.in/' },
          { label: 'IBPS (ibps.in)', to: 'https://www.ibps.in/' },
          { label: 'DigiLocker (digilocker.gov.in)', to: 'https://www.digilocker.gov.in/' },
          { label: 'National Scholarship Portal (scholarships.gov.in)', to: 'https://scholarships.gov.in/' },
          { label: 'MPSC Maharashtra (mpsc.gov.in)', to: 'https://mpsc.gov.in/' },
          { label: 'BPSC Bihar (bpsc.bihar.gov.in)', to: 'https://bpsc.bihar.gov.in/' },
          { label: 'UPPSC Uttar Pradesh (uppsc.up.nic.in)', to: 'https://uppsc.up.nic.in/' },
          { label: 'TNPSC Tamil Nadu (tnpsc.gov.in)', to: 'https://www.tnpsc.gov.in/' },
          { label: 'KPSC Karnataka (kpsc.karnataka.gov.in)', to: 'https://kpsc.karnataka.gov.in/' },
          { label: 'WBPSC West Bengal (psc.wb.gov.in)', to: 'https://psc.wb.gov.in/' },
          { label: 'RPSC Rajasthan (rpsc.rajasthan.gov.in)', to: 'https://rpsc.rajasthan.gov.in/' },
          { label: 'OPSC Odisha (opsc.gov.in)', to: 'https://opsc.gov.in/' },
          { label: 'OSSSC Odisha (osssc.gov.in)', to: 'https://www.osssc.gov.in/' },
        ],
      },
    ],
    questions: [
      ['Are 100 KB, 200 KB, 300 KB, or 500 KB permanent rules for exams?', 'No. Every recruitment or exam cycle can change file formats, pixel dimensions, live-photo rules, and KB caps. Always rely on the active official notification PDF.'],
      ['Can I remove a password from e-Aadhaar or a bank statement safely?', 'Yes, using Unlock PDF — if you know the password. It runs locally without uploading your file or password.'],
    ],
    related: [
      { label: 'Compress PDF', to: '/tool/compress' },
      { label: 'Compress PDF to 100 KB', to: '/compress-pdf-to-100kb' },
      { label: 'Compress PDF to 200 KB', to: '/compress-pdf-to-200kb' },
      { label: 'Unlock PDF', to: '/tool/unlock' },
      { label: 'Protect PDF', to: '/tool/protect' },
      { label: 'Hindi / Hinglish guide', to: '/hi/compress-pdf' },
    ],
  },

  '/download': {
    path: '/download',
    breadcrumbLabel: 'Download',
    title: 'Download InTabPDF – Offline PDF app for Windows, Linux & Android',
    heading: 'Download InTabPDF',
    description:
      'Get the free, open-source offline PDF reader and toolkit for Windows (NSIS/ZIP), Linux (AppImage, DEB, RPM), and Android (APK). No ads, accounts, or uploads.',
    intro:
      'Need to read and process PDFs completely offline? Installed InTabPDF apps work without an internet connection and include a built-in PDF viewer — plus a native camera document scanner on Android.',
    cta: { label: 'Open GitHub Releases', to: 'https://github.com/intabtools/intabpdf/releases' },
    note: 'Ordinary website visits may need an internet connection to load the web tools initially. Installed desktop and Android builds work fully offline.',
    sections: [
      {
        heading: 'Available builds',
        table: {
          caption: 'Current official distribution channels',
          headers: ['Platform', 'Package formats', 'Included features', 'Distribution status'],
          rows: [
            ['Android', 'APK (GitHub Releases)', 'All 13 PDF tools, offline PDF viewer, native camera document scanner, local SAF save & recovery', 'Available now via GitHub Releases (Google Play / IzzyOnDroid / F-Droid not yet published)'],
            ['Windows (x64)', 'NSIS installer & portable ZIP', 'All 13 PDF tools, offline PDF viewer, multi-window support', 'Available now via GitHub Releases'],
            ['Linux (x64)', 'AppImage, DEB, RPM, tar.gz', 'All 13 PDF tools, offline PDF viewer, multi-window support', 'Available now via GitHub Releases (Flathub planned/under evaluation)'],
            ['Web browser', 'No install required', 'All 13 PDF tools processed locally inside your browser tab', 'Live now (PDF opens in browser tab on web)'],
          ],
        },
      },
      {
        heading: 'License & verification',
        bullets: [
          'MIT licensed open-source code published by InTab Tools at github.com/intabtools/intabpdf.',
          'Always download installers and APKs exclusively from official GitHub Releases.',
          'No telemetry, no analytics, no accounts, no ads, and no cloud document uploads.',
        ],
      },
    ],
    questions: [
      ['Is InTabPDF on Google Play or F-Droid?', 'Not yet. Official Android APKs are currently distributed through GitHub Releases.'],
      ['Does the web version work offline?', 'The desktop and Android apps are built for offline use. On the web, your browser may need a connection to load a tool or its processing script.'],
    ],
    related: [
      { label: 'All PDF tools', to: '/' },
      { label: 'About & privacy', to: '/about' },
      { label: 'Compare alternatives', to: '/alternatives' },
    ],
  },

  '/alternatives': {
    path: '/alternatives',
    breadcrumbLabel: 'Alternatives',
    title: 'Free, no-upload PDF tool alternatives compared',
    heading: 'InTabPDF vs popular PDF tools',
    description:
      'Compare InTabPDF with iLovePDF, Smallpdf, Adobe Acrobat, PDF24, PDFgear, Sejda, Xodo, PDF Candy, PDF2Go, Stirling-PDF, BentoPDF, and PDFsam.',
    intro:
      'Choosing a PDF tool comes down to one key trade-off: do you want cloud-hosted conversion features (like Word/OCR/AI), or do you want lightweight, zero-upload local processing with no accounts or ads? This comparison covers verified architecture differences as reviewed on 2026-12-24.',
    cta: { label: 'Browse all 13 local tools', to: '/' },
    note: 'Free limits, retention windows, and pricing of third-party services change periodically. Always check each provider’s current official privacy and pricing pages. InTabPDF does not offer OCR, Word/Excel conversion, DSC eSign, or cloud AI features.',
    sections: [
      {
        heading: 'Architecture & privacy comparison (reviewed 2026-12-24)',
        table: {
          caption: 'Online vs local/offline processing overview',
          headers: ['Product', 'Processing model', 'Account / cost model', 'Open source', 'Notable difference vs InTabPDF'],
          rows: [
            ['InTabPDF', 'Local in browser / offline desktop & Android', 'Free, no account, no ads, no task cap', 'Yes (MIT)', '13 core tools + native viewer & Android scanner; no OCR or Office conversion'],
            ['iLovePDF', 'Cloud web (EEA servers cited; short-window auto-delete)', 'Generous free tier with file/quota caps; paid Pro', 'No', 'Much broader format/OCR suite + Hindi UI; web requires server upload'],
            ['Smallpdf', 'Cloud web (Swiss infra cited; short-window auto-delete)', 'Strict free daily task cap; paid Pro', 'No', 'Polished UX & Office conversions; web uploads files and caps free daily tasks'],
            ['Adobe Acrobat', 'Cloud web / Desktop software', 'Basic free; sign-up prompts; paid Pro for full editing', 'No', 'Industry-standard Office/editing/signatures; closed-source & cloud/account oriented'],
            ['PDF24', 'Hybrid (web uploads to German servers; Windows Creator offline)', 'Free (ad-supported web)', 'No', 'Very generous free tools & offline Windows Creator; proprietary, no Linux/Android app'],
            ['PDFgear', 'Hybrid (local desktop/mobile + mostly local core web; cloud AI)', 'Free, no watermark', 'No', 'Broad editing & AI features; closed-source'],
            ['Sejda', 'Hybrid (cloud web; paid desktop)', 'Hourly free caps & size/page limits', 'No', 'Strong existing-text editing; hourly web limit & server uploads'],
            ['Xodo', 'Hybrid (local web viewer/editor; server OCR/conversions)', 'Basic free; Pro subscription', 'No', 'Cross-platform viewer; Pro locks heavy operations'],
            ['PDF Candy / PDF2Go', 'Cloud web', 'Free with frequency/size caps; paid tiers', 'No', 'Wide format matrix; require uploading files'],
            ['BentoPDF', 'Local browser (WASM)', 'Free', 'Yes (AGPL-3.0)', 'Large browser tool list including OCR; InTabPDF is MIT with lightweight load + native apps'],
            ['Stirling-PDF', 'Self-hosted server (Docker) / desktop', 'Free self-hosted', 'Yes', 'Heavy office/homelab toolkit with OCR/API; InTabPDF needs zero server setup'],
            ['PDFsam / PDF Arranger', 'Offline desktop', 'Free open-source cores', 'Yes', 'Great desktop page organizers; no instant browser toolkit or Android scanner'],
          ],
        },
      },
      {
        heading: 'When InTabPDF is the right choice — and when it is not',
        bullets: [
          'Choose InTabPDF when privacy matters (IDs, bank statements, certificates), when you want zero ads/accounts/task caps, or when you need an MIT open-source toolkit across web, Windows, Linux, and Android.',
          'Choose another tool when you need OCR on scanned text, PDF-to-Word/Excel conversion, cryptographic digital signatures (DSC/eSign), or server-side batch APIs.',
        ],
      },
    ],
    questions: [
      ['Can I verify that InTabPDF never uploads my file?', 'Yes. Open your browser DevTools (Network tab), clear requests, load a PDF in any tool, and run it — you will see zero file-upload POST requests.'],
      ['Is InTabPDF affiliated with any listed competitor?', 'No. All product names belong to their respective owners and are referenced solely for factual comparison.'],
    ],
    related: [
      { label: 'Compress PDF', to: '/tool/compress' },
      { label: 'Merge PDF', to: '/tool/merge' },
      { label: 'Download offline apps', to: '/download' },
      { label: 'About & privacy', to: '/about' },
    ],
  },

  '/hi/compress-pdf': {
    path: '/hi/compress-pdf',
    lang: 'hi-Latn',
    breadcrumbLabel: 'PDF size kam kaise kare',
    title: 'PDF size kam kaise kare – 100 KB, 200 KB bina upload kiye',
    heading: 'PDF size kam kaise kare (bina upload kiye)',
    description:
      'Apne phone ya laptop par bina upload kiye PDF ka size 100 KB, 200 KB ya 500 KB ke paas laayein. Free, no ads, no account aur privacy-first.',
    intro:
      'Agar kisi online form, exam ya certificate portal ke liye PDF file ka size kam karna hai, to InTabPDF se yeh kaam seedha aapke browser me hota hai — bina kisi server par file upload kiye.',
    cta: { label: 'Compress PDF kholein', to: '/tool/compress' },
    note: 'Har PDF file 50 KB ya 100 KB tak nahi pahunch sakti, khaaskar agar usme bahut saare pages ya clear photo scans hon. Download ke baad text aur stamp zaroor check karein.',
    sections: [
      {
        heading: 'PDF ko 100 KB ya 200 KB kaise banayein (step by step)',
        ordered: [
          'Compress PDF tool kholein aur apni PDF file select karein.',
          'Agar PDF me text select hona zaroori hai, to Preserve text mode rakhein aur Target size me 100 KB, 200 KB ya 500 KB chunein.',
          'Agar scanned file abhi bhi limit se badi hai, to Image-only (advanced) mode try karein — isme page image ban jaate hain aur selectable text hat jaata hai.',
          'Compressed PDF download karein aur submit karne se pehle naam, roll number aur date dhyan se padhein.',
        ],
      },
      {
        heading: 'Dhyan rakhne wali baatein',
        bullets: [
          'Photo aur signature aksar JPG/JPEG (jaise 20 KB–50 KB) maange jaate hain, jabki marksheet aur certificates PDF me maange jaate hain. Form ki official notification zaroor check karein.',
          'Aadhaar, PAN, marksheet aur bank statement jaise personal documents bina upload kiye apne device par process karna zyada safe hai.',
          'Offline use ke liye aap GitHub Releases se Windows, Linux ya Android app bhi download kar sakte hain.',
        ],
      },
    ],
    questions: [
      ['Kya meri PDF kisi server par upload hoti hai?', 'Nahi. Saara kaam aapke phone ya computer ke browser me locally hota hai. Koi account ya ad nahi hai.'],
      ['Kya image-only compression ke baad text copy hota hai?', 'Nahi. Image-only mode me har page ek image ban jaata hai, isliye original file hamesha sambhal kar rakhein.'],
    ],
    related: [
      { label: 'Compress PDF', to: '/tool/compress' },
      { label: 'Compress PDF to 100 KB', to: '/compress-pdf-to-100kb' },
      { label: 'Compress PDF to 200 KB', to: '/compress-pdf-to-200kb' },
      { label: 'Indian forms PDF guide', to: '/guides/compress-pdf-for-indian-forms' },
    ],
  },
};

export const CONTENT_PAGE_LIST = Object.values(CONTENT_PAGES);
