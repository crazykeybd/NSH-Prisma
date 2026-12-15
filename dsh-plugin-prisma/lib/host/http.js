/** JSON responses for the Prisma integration's Host routes. */
export function sendJson(res, status, value) {
    if (res.destroyed)
        return;
    const body = JSON.stringify(value);
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(body);
}
