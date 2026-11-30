document.getElementById('code').value = window.location.hash.slice(1);

document.getElementById('report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = document.getElementById('message');
    try {
        const response = await fetch('/api/report', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code: document.getElementById('code').value,
                reason: document.getElementById('reason').value,
            }),
        });
        const data = await response.json().catch(() => ({}));
        message.textContent = response.ok ? 'Thank you. Your report was sent.' : data.error || 'Something went wrong';
    } catch {
        message.textContent = 'Could not reach the server';
    }
});
