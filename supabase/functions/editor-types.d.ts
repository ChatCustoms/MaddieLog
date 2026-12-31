// Only for the editor: describes the parts of Supabase's Deno runtime that the
// functions here use, so that VS Code doesn't report them as errors. Never
// deployed.

declare namespace Deno {
  const env: { get(name: string): string | undefined };
  function serve(handler: (request: Request) => Response | Promise<Response>): void;
}

declare module 'npm:web-push@3.6.7' {
  type RequestDetails = {
    endpoint: string;
    method: string;
    headers: Record<string, string>;
    body: Uint8Array<ArrayBuffer> | null;
  };

  const webpush: {
    generateRequestDetails(
      subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
      payload: string,
      options: {
        TTL: number;
        urgency: 'very-low' | 'low' | 'normal' | 'high';
        vapidDetails: { subject: string; publicKey: string; privateKey: string };
      }
    ): RequestDetails;
  };
  export default webpush;
}
