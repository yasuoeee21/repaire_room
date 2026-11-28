// Client for the local integration tests and demo evaluation scripts.
export async function signIn(base, identity) {
  const response = await fetch(base + "/api/login", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(identity),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!response.ok || !cookie) throw new Error("无法进入测试工作台，HTTP " + response.status);
  return (path, body) => fetch(base + path, body === undefined ? { headers: { cookie } } : {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
  });
}
