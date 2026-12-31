function sha256Hex_(value) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value), Utilities.Charset.UTF_8);
  return bytesToHex_(bytes);
}

function bytesToHex_(bytes) {
  return bytes.map(function (byte) { return ((byte + 256) % 256).toString(16).padStart(2, "0"); }).join("");
}

function hexToBytes_(hex) {
  const result = [];
  for (let i = 0; i < hex.length; i += 2) {
    const value = parseInt(hex.substr(i, 2), 16);
    result.push(value > 127 ? value - 256 : value);
  }
  return result;
}

function xorBytes_(left, right) {
  return left.map(function (value, index) {
    const xor = ((value + 256) % 256) ^ ((right[index] + 256) % 256);
    return xor > 127 ? xor - 256 : xor;
  });
}

function pbkdf2Sha256_(password, saltHex, iterations) {
  const passwordBytes = Utilities.newBlob(String(password), "text/plain").getBytes();
  const saltBytes = hexToBytes_(saltHex).concat([0, 0, 0, 1]);
  let u = Utilities.computeHmacSha256Signature(saltBytes, passwordBytes);
  let derived = u.slice();
  for (let i = 1; i < iterations; i += 1) {
    u = Utilities.computeHmacSha256Signature(u, passwordBytes);
    derived = xorBytes_(derived, u);
  }
  return bytesToHex_(derived);
}

function newSaltHex_() {
  return sha256Hex_(Utilities.getUuid() + "|" + Utilities.getUuid() + "|" + new Date().getTime()).slice(0, 32);
}

function createPasswordHash_(password) {
  if (typeof password !== "string" || password.length < 10 || password.length > 256) {
    throw appError_("VALIDATION_ERROR", "Password harus terdiri dari 10–256 karakter.", false, { password: "Gunakan minimal 10 karakter." });
  }
  const salt = newSaltHex_();
  const iterations = APP_CONFIG.PASSWORD_HASH_ITERATIONS;
  return { salt: salt, hash: "pbkdf2-sha256$" + iterations + "$" + pbkdf2Sha256_(password, salt, iterations) };
}

function verifyPassword_(password, salt, storedHash) {
  if (!salt || !storedHash || typeof password !== "string") return false;
  const parts = String(storedHash).split("$");
  if (parts.length !== 3 || parts[0] !== "pbkdf2-sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > 300000) return false;
  const candidate = pbkdf2Sha256_(password, salt, iterations);
  return constantTimeEqual_(candidate, parts[2]);
}

function constantTimeEqual_(left, right) {
  left = String(left || "");
  right = String(right || "");
  let diff = left.length ^ right.length;
  const max = Math.max(left.length, right.length);
  for (let i = 0; i < max; i += 1) diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  return diff === 0;
}

function opaqueSessionToken_() { return Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, ""); }

function canonicalJson_(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson_).join(",") + "]";
  return "{" + Object.keys(value).sort().map(function (key) { return JSON.stringify(key) + ":" + canonicalJson_(value[key]); }).join(",") + "}";
}
