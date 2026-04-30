pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';

// ফাইল সিলেক্ট করলে সুন্দর করে ফাইলের সংখ্যা দেখাবে (innerHTML সরানো হয়েছে সিকিউরিটির জন্য)
document.getElementById('pdfInput').addEventListener('change', function (e) {
    const fileCount = e.target.files.length;
    const textElement = document.getElementById('fileCountText');

    textElement.textContent = ''; // Clear previous content

    if (fileCount > 0) {
        const span = document.createElement('span');
        span.style.color = '#28a745';
        span.textContent = `${fileCount} File(s) Selected & Ready to process!`;
        textElement.appendChild(span);
    } else {
        textElement.textContent = "Drag & Drop or Click to Select PDFs";
    }
});

// ব্রাউজারকে ল্যাগ থেকে বাঁচানোর জন্য ইয়েল্ডিং ফাংশন
const yieldThread = () => new Promise(resolve => setTimeout(resolve, 0));

document.getElementById('processBtn').addEventListener('click', async () => {
    const fileInput = document.getElementById('pdfInput');
    const processBtn = document.getElementById('processBtn');
    const loaderBox = document.getElementById('loaderBox');
    const statusText = document.getElementById('statusText');
    const customerHighlight = document.getElementById('customerHighlight');
    const resultMessage = document.getElementById('resultMessage');

    if (fileInput.files.length === 0) {
        showResult("error", "⚠️ Please select at least one PDF file!");
        return;
    }

    // আপলোড করা ফাইলের নাম থেকে '.pdf' অংশটুকু কেটে নিয়ে ZIP এর নাম ঠিক করা হচ্ছে
    let originalFileName = fileInput.files[0].name;
    let zipBaseName = originalFileName.replace(/\.[^/.]+$/, ""); // .pdf রিমুভ করা
    let finalZipName = `${zipBaseName}.zip`;

    processBtn.disabled = true;
    resultMessage.style.display = 'none';
    loaderBox.style.display = 'flex';
    statusText.innerText = "Reading files...";

    const zip = new JSZip();
    let groupedPDFs = {};
    let currentId = null;

    // PDF পেজ থেকে কাস্টমার আইডি এবং সম্পূর্ণ নাম বের করার নিখুঁত লজিক
    async function extractInfo(pdfPage) {
        const textContent = await pdfPage.getTextContent();

        const textStr = textContent.items
            .map(item => item.str.trim())
            .filter(str => str.length > 0)
            .join(' | ');

        let idMatch = textStr.match(/\b(91\d{8})\b/);
        let custId = idMatch ? idMatch[1] : null;

        let name = null;

        if (custId) {
            let parts = textStr.split(custId);
            if (parts.length > 1) {
                let afterIdText = parts[1];
                let segments = afterIdText.split(' | ');

                for (let seg of segments) {
                    seg = seg.trim();
                    if (!seg || /^(Name:?|Address:?|FI Customer|Opening|Security|Kolkata)/i.test(seg)) {
                        continue;
                    }
                    if (/[A-Z]/i.test(seg) && seg.length > 3) {
                        name = seg;
                        name = name.replace(/^Name:\s*/i, '').replace(/^Address:\s*/i, '').trim();
                        break;
                    }
                }
            }
        }

        return { id: custId, name: name };
    }

    function showResult(type, text) {
        loaderBox.style.display = 'none';
        resultMessage.className = `message ${type}`;
        resultMessage.innerText = text;
        processBtn.disabled = false;
    }

    try {
        let totalFiles = fileInput.files.length;
        let currentFileIndex = 0;

        for (let file of fileInput.files) {
            currentFileIndex++;
            statusText.innerText = `Processing File ${currentFileIndex} of ${totalFiles}...`;
            await yieldThread();

            const arrayBuffer = await file.arrayBuffer();
            const pdfDoc = await PDFLib.PDFDocument.load(arrayBuffer);
            const totalPages = pdfDoc.getPageCount();
            const pdfTextDoc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

            for (let i = 0; i < totalPages; i++) {
                if (i % 2 === 0) await yieldThread();

                statusText.innerText = `Analyzing Page ${i + 1} of ${totalPages} (File ${currentFileIndex})`;

                const info = await extractInfo(await pdfTextDoc.getPage(i + 1));

                if (info.id) {
                    currentId = info.id;
                }

                if (currentId) {
                    if (!groupedPDFs[currentId]) {
                        groupedPDFs[currentId] = {
                            name: info.name,
                            doc: await PDFLib.PDFDocument.create()
                        };
                        if (info.name) customerHighlight.innerText = `Found: ${info.name}`;
                    } else {
                        if (!groupedPDFs[currentId].name && info.name) {
                            groupedPDFs[currentId].name = info.name;
                            customerHighlight.innerText = `Found: ${info.name}`;
                        }
                    }

                    const [copiedPage] = await groupedPDFs[currentId].doc.copyPages(pdfDoc, [i]);
                    groupedPDFs[currentId].doc.addPage(copiedPage);
                }
            }
        }

        statusText.innerText = "Packaging files into ZIP...";
        customerHighlight.innerText = "Ensuring perfect file names...";
        await yieldThread();

        let finalNamesTracker = {};

        let fileCount = 0;
        const totalUniqueCustomers = Object.keys(groupedPDFs).length;

        for (const [custId, data] of Object.entries(groupedPDFs)) {
            fileCount++;
            if (fileCount % 5 === 0) {
                statusText.innerText = `Zipping file ${fileCount} of ${totalUniqueCustomers}...`;
                await yieldThread();
            }

            let baseName = data.name ? `${data.name} - ${custId}` : `Unknown_Dealer - ${custId}`;
            let safeName = baseName.replace(/[^a-zA-Z0-9 \(\)&-]/g, "").trim();

            let finalFileName = "";

            if (!finalNamesTracker[safeName]) {
                finalNamesTracker[safeName] = 1;
                finalFileName = `${safeName}.pdf`;
            } else {
                let duplicateCount = finalNamesTracker[safeName];
                finalFileName = `${safeName} ${duplicateCount}.pdf`;
                finalNamesTracker[safeName]++;
            }

            const pdfBytes = await data.doc.save();
            zip.file(finalFileName, pdfBytes);
        }

        statusText.innerText = `Downloading ${finalZipName}...`;
        await yieldThread();

        const zipBlob = await zip.generateAsync({ type: "blob", compression: "STORE" });
        const zipUrl = URL.createObjectURL(zipBlob);

        // ⭐ এখানে ফাইলের অরিজিনাল নাম দিয়ে ZIP সেভ করা হচ্ছে ⭐
        const a = document.createElement("a");
        a.href = zipUrl;
        a.download = finalZipName;
        a.style.display = "none";

        document.body.appendChild(a);
        a.click();

        setTimeout(() => {
            document.body.removeChild(a);
            URL.revokeObjectURL(zipUrl);
        }, 100);

        showResult("success", "🎉 Process Complete! ZIP Downloaded Successfully!");

    } catch (error) {
        console.error(error);
        showResult("error", "❌ An error occurred! Check the console for details.");
    }
});