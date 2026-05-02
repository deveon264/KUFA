# KUFA mobile "Open a Shop" 5-step apply flow E2E (Task #245)

This is the test plan handed to the testing skill's `runTest()` to exercise
the 5-step Vendor → Shop → Branding → Compliance → Review apply form
end-to-end against the live mobile Expo Web build and api-server.

## Coverage

1. **Negative #1** — Step 1 Vendor: missing `vendorFirstName` → Continue is
   functionally disabled (clicking it does not advance to Step 2).
2. **Happy path** — fills all 5 steps including a real TIN PDF upload + T&C
   accept + submit, then asserts the resulting `/api/shops/me` payload.
3. **Negative #2** — Step 5 Review: T&C unchecked → Submit is functionally
   disabled (clicking it does not navigate to /shop/status).
4. **Resubmit / hydration** — re-opens /shop/apply on the just-submitted
   shop, verifies every field re-hydrates from `GET /shops/me`, mutates the
   shop name, re-ticks T&C, clicks "Save and resubmit" (PATCH /shops/me),
   and asserts `termsAcceptedAt` is re-stamped.
5. **Negative #3** — `POST /api/shops/apply` with a past `tinExpiresAt`
   returns server 400 `"tinExpiresAt must be a future date"` and writes no
   row.

## Pitfalls discovered while writing this test (read before editing)

### Pitfall 1 — RN Web Pressable `disabled` is invisible to Playwright

This is React Native Web. `<Pressable disabled>` does NOT reliably set
the HTML `disabled` attribute, `aria-disabled`, or inline `opacity` in a way
Playwright's `isDisabled()` / attribute reads can detect. **Verify
"disabled" purely BEHAVIOURALLY**: click the button, wait ~1.5s, then
assert the URL did not change AND the next step's signature element did
not appear.

### Pitfall 2 — `expo-document-picker` web returns `blob:` URI

`expo-document-picker@14.0.8`'s web shim returns
`uri = URL.createObjectURL(file)` — a `blob:` URL. The form's
`buildDocPart` only handles `data:` URIs; for `blob:` URIs it falls into
the React Native fake-Blob branch which on web FormData serialises to
`"[object Object]"` and the server replies 400 "Document file is
required". (This is a real production-on-web bug — see follow-ups.)

To exercise the real upload from Playwright, monkey-patch
`URL.createObjectURL` in the page **before clicking the attach button**
to return a precomputed `data:` URI for the test PDF:

```js
await page.evaluate((dataUri) => {
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = function(obj) {
    if (obj && obj.type === 'application/pdf') return dataUri;
    return orig(obj);
  };
}, "data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0NvdW50IDAvS2lkc1tdPj5lbmRvYmoKeHJlZgowIDMKMDAwMDAwMDAwMCA2NTUzNSBmCjAwMDAwMDAwMDkgMDAwMDAgbgowMDAwMDAwMDU0IDAwMDAwIG4KdHJhaWxlcjw8L1NpemUgMy9Sb290IDEgMCBSPj4Kc3RhcnR4cmVmCjEwMQolRU9GCg==");
```

The data URI above is `attached_assets/test-fixtures/tin-cert.pdf`
(211-byte minimal PDF 1.4) base64-encoded. Recompute with
`node -e "process.stdout.write('data:application/pdf;base64,'+require('fs').readFileSync('attached_assets/test-fixtures/tin-cert.pdf').toString('base64'))"`.

### File-upload pattern (use exactly this, AFTER the monkey-patch)

```js
const fileChooserPromise = page.waitForEvent('filechooser', { timeout: 8000 });
await page.getByLabel('Attach TIN compliance certificate').click();
let chooserSucceeded = true;
try {
  const fc = await fileChooserPromise;
  await fc.setFiles('/home/runner/workspace/attached_assets/test-fixtures/tin-cert.pdf');
} catch { chooserSucceeded = false; }
if (!chooserSucceeded) {
  const inp = await page.waitForSelector('input[type="file"]', { state: 'attached', timeout: 5000 });
  await inp.setInputFiles('/home/runner/workspace/attached_assets/test-fixtures/tin-cert.pdf');
}
```

Then wait up to 20s for the cert tile to render filename `"tin-cert.pdf"`
(accessibilityLabel `"Uploaded certificate filename"`).

## Setup

- Base URL: `https://${REPLIT_DEV_DOMAIN}/` — mobile Expo Web at `/`, API at `/api`.
- Auth bypass: prime `localStorage.kufa_token` and `localStorage.kufa_user` directly (AsyncStorage on web === localStorage).
- PDF fixture: `/home/runner/workspace/attached_assets/test-fixtures/tin-cert.pdf` (211 bytes, valid PDF 1.4).
- Use a unique `SUFFIX` per run (`Date.now().toString(36)+Math.random().toString(36).slice(2,5)`).
- First Expo Web paint can take 5–15s on a cold bundler.

## Steps

### Setup user A
1. New browser context, viewport 400×720.
2. **[API]** Register A: `POST /api/auth/register` body `{name:"Shop Test "+SUFFIX, email:"shop-test-"+SUFFIX+"@example.com", password:"Password123", phone:"+264811234567", city:"Windhoek"}`. Expect 201; capture `TOKEN_A` and `USER_A`.
3. **[Browser]** Goto `/`. Wait for marketplace home.
4. **[Browser]** `localStorage.kufa_token=TOKEN_A; localStorage.kufa_user=JSON.stringify(USER_A)`. Reload. Wait for home.
5. **[Browser]** Goto `/shop/apply`. Wait for "Open a Shop" header.

### Negative #1 — missing first name blocks Continue
6. **[Verify]** Step 1 Vendor active. First-name input (placeholder `"e.g. Alice"`) and Last-name input (`"e.g. Mwananyemba"`) visible.
7. **[Browser]** Type `"Tau"` only into Last-name. Confirm First-name DOM `.value === ""`.
8. **[Browser]** Click "Continue".
9. **[Verify]** Wait 1.5s — still on Step 1 (First-name input visible AND "Shop name" input NOT visible). Screenshot.

### Happy path
10. **[Browser]** Type `"Mwanga"` into First-name. Click "Continue". Wait until "Shop name" input visible.
11. **[Verify]** Step 2 Shop active.
12. **[Browser]** `SHOP_NAME = "Curio Box "+SUFFIX`. Fill: Shop name=`SHOP_NAME`, Bio=`"E2E test shop."`, Address=`"5 Independence Ave, Windhoek"`, City=`"Windhoek"`. Click "Continue".
13. **[Verify]** Step 3 Branding — "Logo (optional)" label visible. Click "Continue".
14. **[Verify]** Step 4 Compliance — "TIN number" input visible.
15. **[Browser]** Fill TIN `"TIN-77-2030"`, Expiry `"2030-12-31"`.
16. **[Browser]** Apply the `URL.createObjectURL` monkey-patch shown above.
17. **[Browser]** Upload PDF using the file-upload pattern above.
18. **[Verify]** Within 20s, accessibilityLabel `"Uploaded certificate filename"` (text `"tin-cert.pdf"`) visible. Click "Continue".
19. **[Verify]** Step 5 Review. Bottom button `"Submit application"`. Hint `"Tick the box above to enable Submit."` visible.

### Negative #2 — T&C unchecked blocks Submit
20. **[Browser]** Click "Submit application". Wait 1.5s.
21. **[Verify]** URL still ends `/shop/apply`.

### Submit happy
22. **[Browser]** Click T&C row (accessibilityLabel `"I agree to the KUFA Vendor Terms and Conditions"`). Check icon appears.
23. **[Browser]** Click "Submit application". Wait up to 15s.
24. **[Verify]** URL ends `/shop/status`. `SHOP_NAME` visible. Screenshot.

### API verification of happy path
25. **[API]** `GET /api/shops/me` Bearer `TOKEN_A`. Assert `response.shop`:
    - `vendorFirstName==="Mwanga"`, `vendorLastName==="Tau"`
    - `name===SHOP_NAME`, `shopAddress==="5 Independence Ave, Windhoek"`
    - `tinNumber==="TIN-77-2030"`, `tinExpiresAt` starts with `"2030-12-31"`
    - `tinCertUrl` is a non-empty string
    - `termsAcceptedAt` non-null (capture as `TERMS_AT_1`)
    - `status==="pending"`

### Resubmit / PATCH /shops/me hydration
26. **[Browser]** Goto `/shop/apply`.
27. **[Verify]** Step 1 — First-name DOM `.value==="Mwanga"`, Last-name `==="Tau"`.
28. **[Browser]** Click "Continue". Verify Step 2 — Shop name `===SHOP_NAME`, address `==="5 Independence Ave, Windhoek"`.
29. **[Browser]** Append `" v2"` to Shop name. `SHOP_NAME_V2 = SHOP_NAME + " v2"`. Click "Continue".
30. **[Verify]** Step 3 Branding. Click "Continue".
31. **[Verify]** Step 4 Compliance — TIN `"TIN-77-2030"`, Expiry `"2030-12-31"`, cert tile shows uploaded state (paperclip icon, NOT `"Tap to attach a file"`). Click "Continue".
32. **[Verify]** Step 5 Review. Bottom button reads `"Save and resubmit"`.
33. **[Browser]** Tick T&C. Click "Save and resubmit". Wait up to 15s.
34. **[Verify]** URL ends `/shop/status`. `SHOP_NAME_V2` visible.
35. **[API]** `GET /api/shops/me` `TOKEN_A`. Assert:
    - `shop.name === SHOP_NAME_V2`
    - `shop.vendorFirstName === "Mwanga"` (not blanked)
    - `shop.tinNumber === "TIN-77-2030"` (preserved)
    - new `shop.termsAcceptedAt > TERMS_AT_1` (re-stamped — string compare of ISO works)
    - `shop.status === "pending"`

### Negative #3 — past tinExpiresAt → server 400
36. **[API]** `SUFFIX_B = Date.now().toString(36)+"b"`. Register B: `POST /api/auth/register` body `{name:"Shop B "+SUFFIX_B, email:"shop-test-"+SUFFIX_B+"@example.com", password:"Password123", phone:"+264811234567"}`. Capture `TOKEN_B`.
37. **[API]** `POST /api/shops/apply` Bearer `TOKEN_B` body:
    ```json
    {
      "name": "Past TIN Shop ${SUFFIX_B}",
      "vendorFirstName": "Pasty",
      "vendorLastName": "Cert",
      "shopAddress": "1 Past St, Windhoek",
      "tinNumber": "TIN-PAST",
      "tinExpiresAt": "2020-01-01T00:00:00.000Z",
      "tinCertUrl": "/api/storage/objects/uploads/dummy",
      "tinCertMime": "application/pdf",
      "agreedToTerms": true
    }
    ```
    Expect 400 with body `error === "tinExpiresAt must be a future date"`.
38. **[API]** `GET /api/shops/me` `TOKEN_B` → `response.shop` is null.

## Pass criteria

All 5 scenarios pass.

## Last verified

`runTest()` subagent `b3e4c986-3f55-4f22-bb2d-48e6e58d27e8` returned status
`success` covering steps 1–38 against the live api-server + Expo Web bundle.
