const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS',
  'Cache-Control': 'no-store',
};

Deno.serve((request: Request) => {
  const {method} = request;
  if (method === 'OPTIONS') {
    return new Response(null, {status: 204, headers});
  }

  return new Response(method === 'HEAD' ? null : '{"error":"LEGACY_ENDPOINT_RETIRED"}', {
    status: 410,
    headers: {...headers, 'Content-Type': 'application/json'},
  });
});
