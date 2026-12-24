import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";

// Opt-in: runs against a uniquely named local scratch database. Live mode uses
// the configured text and Cloudflare APIs with entirely fictional data.
test("Promotional API generates, stores, approves and downloads promotional media", {
  skip: process.env.PROMO_INTEGRATION_TEST !== "1",
  timeout: 900000,
}, async t => {
  const databaseName = `gtm_promo_test_${process.pid}_${randomUUID().replaceAll("-", "")}`;
  process.env.MONGO_URI = `mongodb://127.0.0.1:27017/${databaseName}`;
  process.env.JWT_SECRET = randomUUID();
  const live = process.env.PROMO_LIVE_TEST === "1";
  const reelOnly = process.env.PROMO_REEL_TEST === "1";
  const serviceMode = process.env.PROMO_SERVICE_TEST === "1";
  const { default: mongoose } = await import("mongoose");
  const { default: app } = await import("../../app.js");
  const { User } = await import("../users/user.model.js");
  const { Campaign } = await import("../campaigns/campaign.model.js");
  const { BusinessProfile } = await import("../profiles/businessProfile.model.js");
  const { ServiceListing } = await import("../serviceListings/serviceListing.model.js");
  const { ServiceProviderProfile } = await import("../profiles/serviceProviderProfile.model.js");
  const { OpportunityScan } = await import("../opportunities/opportunity.models.js");
  const { ServiceLeadQualificationRun } = await import("../leadQualification/leadQualification.models.js");
  const { generateToken } = await import("../../utils/generateToken.js");
  const { PromoContent, PromoPrompt, PromoConfig, ServicePromoConfig, PromoPolicy, PromoQuota, PromoReelScene, IMAGE_SIZES } = await import("./promo.models.js");
  const { AIRecommendationConfig } = await import("../aiRecommendations/models/aiRecommendationConfig.model.js");
  const originalFetch = globalThis.fetch;
  let server;
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
    await Promise.all([User, Campaign, BusinessProfile, ServiceListing, ServiceProviderProfile, OpportunityScan, ServiceLeadQualificationRun,
      PromoContent, PromoPrompt, PromoConfig, ServicePromoConfig, PromoPolicy, PromoQuota, PromoReelScene, AIRecommendationConfig].map(model => model.init()));
    const password = randomUUID();
    const [business, other, service, otherService, admin] = await User.create([
      { fullName: "Test Business", email: "business@example.invalid", password, role: "business", isEmailVerified: true },
      { fullName: "Other Business", email: "other@example.invalid", password, role: "business", isEmailVerified: true },
      { fullName: "Test Service", email: "service@example.invalid", password, role: "service_provider", isEmailVerified: true },
      { fullName: "Other Service", email: "other-service@example.invalid", password, role: "service_provider", isEmailVerified: true },
      { fullName: "Test Admin", email: "admin@example.invalid", password, role: "admin", isEmailVerified: true },
    ]);
    const campaign = await Campaign.create({ userId: business._id, name: "Sample tea campaign", productName: "Herbal tea",
      description: "Loose herbal tea for cafes and home customers.", audience: "Tea enthusiasts and cafe owners",
      keywords: ["tea", "cafes"], targetLocations: ["Karachi"] });
    await BusinessProfile.create({ userId: business._id, businessName: "Sample Tea Co", productDescription: "Herbal tea" });
    const listing = await ServiceListing.create({ userId: service._id, name: "Sample Event Photography", category: "photography",
      description: "Professional event and product photography for local cafes and small shops.", targetMarket: ["Cafe owners", "Small shops"],
      keywords: ["photography", "events"], locations: ["Karachi"], availability: "project_based" });
    await ServiceProviderProfile.create({ userId: service._id, skills: ["Photography", "Photo editing"], experience: "Three years" });
    const scan = await OpportunityScan.create({ userId: service._id, serviceId: listing._id, service: { name: listing.name },
      queries: ["photography opportunities"], status: "completed", results: [{
        id: "fictional-lead", name: "Fictional contact", handle: "fictional-contact", sourceUrl: "https://example.invalid",
        domain: "example.invalid", source: "Google Search", category: "Event photography", location: "Karachi",
        match: 95, tier: "high", saved: true, contact: { email: "private@example.invalid" },
      }] });
    await ServiceLeadQualificationRun.create({ userId: service._id, role: "Service", sourceRunId: scan._id, contextId: listing._id,
      title: listing.name, model: "test", status: "completed", leads: [{ sourceLeadId: "fictional-lead",
        lead: { email: "private@example.invalid" }, score: 95, status: "Qualified", decision: "Approved", contactReadiness: "Needs contact details" }] });
    const actor = serviceMode ? service : business;
    const outsider = serviceMode ? otherService : other;
    const crossRole = serviceMode ? business : service;
    const sourceField = serviceMode ? "serviceId" : "campaignId";
    const role = actor.role;
    const counters = { text: 0, image: 0 };
    const imageSizes = [];
    let simulateImageFailure = false;
    let simulateTextFailure = false;
    let simulateQwenOutage = false;
    let imageGate;
    if (!live) {
      process.env.CLOUDFLARE_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
      process.env.CLOUDFLARE_API_TOKEN = "test-only";
    }
    t.mock.method(globalThis, "fetch", async (url, options) => {
      const address = String(url);
      if (address.startsWith("http://127.0.0.1:")) return originalFetch(url, options);
      if (address.includes("api.cloudflare.com")) {
        counters.image += 1;
        imageSizes.push([Number(options.body.get("width")), Number(options.body.get("height"))]);
        if (live) return originalFetch(url, options);
        if (simulateImageFailure || (reelOnly && counters.image === 2)) return Response.json({ success: false, errors: [{ code: 10000 }] }, { status: 401 });
        if (imageGate) {
          imageGate.started();
          await imageGate.release;
        }
        return Response.json({ success: true, result: { image: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK4YAAAAASUVORK5CYII=" } });
      }
      counters.text += 1;
      if (live) return originalFetch(url, options);
      if (simulateQwenOutage && address.endsWith("/chat/completions")) return new Response("Error 1033", { status: 530 });
      const body = JSON.parse(options.body);
      const userPrompt = body.messages?.at(-1)?.content || body.contents?.[0]?.parts?.[0]?.text;
      const request = JSON.parse(userPrompt);
      if (serviceMode) {
        assert.equal(request.context.service.name, listing.name);
        assert.deepEqual(request.context.serviceProfile.skills, ["Photography", "Photo editing"]);
        assert.equal(request.context.opportunities.total, 1);
        assert.equal(request.context.leads.qualification[0].count, 1);
        assert.doesNotMatch(JSON.stringify(request.context), /private@example\.invalid|Fictional contact/);
        assert.equal(request.context.campaign, undefined);
      }
      const output = request.outputFormat.prompt
        ? { prompt: serviceMode ? "Promote event photography to local cafe owners." : "Promote herbal tea to cafe owners." }
        : serviceMode
          ? { headline: "Professional event photography", caption: "Capture your next event.", hashtags: "#Photography", cta: "Book a consultation", imagePrompt: "Professional camera and event photographer" }
          : { headline: "Discover herbal tea", caption: "Try our loose herbal tea.", hashtags: "#Tea", cta: "Learn more", imagePrompt: "Herbal tea in a cup, professional product photography" };
      if (request.type === "Reel" && !request.outputFormat.prompt) {
        output.scenes = (serviceMode ? ["Capture your event", "Professional photography", "Book a consultation"] : ["Discover herbal tea", "Enjoy an aromatic cup", "Learn more today"]).map(text => ({ text, imagePrompt: output.imagePrompt }));
        delete output.imagePrompt;
      }
      const text = simulateTextFailure ? '{"unexpected":"output"}' : JSON.stringify(output);
      return address.endsWith("/chat/completions")
        ? Response.json({ model: body.model, choices: [{ finish_reason: "stop", message: { content: text } }] })
        : Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] });
    });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api/promotional-content`;
    const request = async (path, method, actor, body) => {
      const response = await fetch(base + path, { method, headers: {
        ...(actor && { Authorization: `Bearer ${generateToken(actor._id)}` }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      const mimeType = response.headers.get("content-type") || "";
      return { status: response.status, mimeType, data: mimeType.includes("application/json")
        ? await response.json() : Buffer.from(await response.arrayBuffer()) };
    };
    const id = String(serviceMode ? listing._id : campaign._id);
    const promptBody = { [sourceField]: id, type: "Post" };
    assert.equal((await request("", "GET")).status, 401);
    assert.equal((await request("", "GET", crossRole)).data.data.length, 0);
    assert.equal((await request("/prompt", "POST", crossRole, promptBody)).status, 400);
    assert.equal((await request("/admin/policy", "GET", actor)).status, 403);
    assert.equal((await request("/prompt", "POST", actor, { ...promptBody, type: "Invalid" })).status, 400);
    assert.equal((await request("/prompt", "POST", actor, { ...promptBody, [sourceField]: "invalid" })).status, 400);
    assert.equal((await request("/prompt", "POST", actor, { ...promptBody, userId: String(outsider._id) })).status, 400);
    assert.equal((await request("/prompt", "POST", outsider, promptBody)).status, 404);
    const policy = await request("/admin/policy", "GET", admin);
    assert.equal(policy.status, 200);
    assert.equal(policy.data.data.daily, 40);
    assert.equal(policy.data.data.globalDaily, 100);
    assert.equal(policy.data.data.dailyNeuronBudget, 9500);
    const { claims, spam, approval, format, globalDaily, regeneration, version } = policy.data.data;
    const policyInput = { claims, spam, approval, format, daily: 40, globalDaily, regeneration, version };
    if (reelOnly) {
      const start = Date.now();
      const prompt = await request("/prompt", "POST", actor, { [sourceField]: id, type: "Reel" });
      assert.equal(prompt.status, 200, prompt.data.message);
      const created = await request("", "POST", actor, { [sourceField]: id, type: "Reel",
        prompt: prompt.data.data.prompt, promptId: prompt.data.data.id, requestId: randomUUID() });
      assert.equal(created.status, 201, created.data.message);
      const draft = created.data.data;
      assert.equal(draft.role, role);
      assert.equal(draft.sourceId, id);
      assert.equal(draft.scenes.length, 3);
      const endpoint = `/${draft.id}/reel`;
      const edit = { headline: draft.headline, caption: draft.caption, hashtags: draft.hashtags, cta: draft.cta,
        sceneTexts: draft.scenes.map(scene => scene.text), status: "Approved" };
      assert.equal((await request(`/${draft.id}/image`, "POST", actor, {})).status, 400);
      assert.equal((await request(endpoint, "POST", outsider, {})).status, 404);
      assert.equal((await request(endpoint, "POST", crossRole, {})).status, 404);
      assert.equal((await request(`/${draft.id}`, "PATCH", actor, edit)).status, 400);
      if (!live) {
        const { reserveImage } = await import("./promo.quota.js");
        const restricted = await request("/admin/policy", "PUT", admin, { ...policyInput, daily: 5 });
        assert.equal(restricted.status, 200);
        for (let i = 0; i < 5; i += 1) await reserveImage(actor._id, restricted.data.data, IMAGE_SIZES.Story);
        const blocked = await request(endpoint, "POST", actor, {});
        assert.equal(blocked.data.data.imageState, "failed");
        assert.match(blocked.data.data.imageError, /Daily image quota is insufficient/);
        assert.ok(blocked.data.data.imageRetryAt);
        assert.equal(counters.image, 0);
        const raised = await request("/admin/policy", "PUT", admin,
          { ...policyInput, version: restricted.data.data.version });
        assert.equal(raised.data.data.daily, 40);
        const unblocked = await request(`/${draft.id}`, "GET", actor);
        assert.equal(unblocked.data.data.imageRetryAt, undefined);
        const failed = await request(endpoint, "POST", actor, {});
        assert.equal(failed.data.data.imageState, "failed", failed.data.data.imageError);
        assert.equal(failed.data.data.reelScenesReady, 1);
        assert.match(failed.data.data.imageError, /valid Workers AI token/);
      }
      const rendered = await request(endpoint, "POST", actor, {});
      assert.equal(rendered.status, 200, rendered.data.message);
      assert.equal(rendered.data.data.imageState, "ready", rendered.data.data.imageError);
      assert.equal(rendered.data.data.reelScenesReady, 3);
      assert.equal(rendered.data.data.videoDuration, 15);
      assert.equal(rendered.data.data.videoWidth, 1080);
      assert.equal(rendered.data.data.videoHeight, 1920);
      const video = await request(endpoint, "GET", actor);
      assert.equal(video.status, 200);
      assert.match(video.mimeType, /^video\/mp4/);
      assert.equal(video.data.toString("ascii", 4, 8), "ftyp");
      const mvhd = video.data.indexOf("mvhd");
      assert.ok(mvhd > 0);
      assert.equal(video.data[mvhd + 4], 0);
      assert.equal(video.data.readUInt32BE(mvhd + 20) / video.data.readUInt32BE(mvhd + 16), 15);
      assert.equal((await request(endpoint, "GET", outsider)).status, 404);
      assert.equal((await request(endpoint, "GET", crossRole)).status, 404);
      assert.equal((await request(`/${draft.id}/image`, "GET", actor)).status, 404);
      assert.equal((await request(`/${draft.id}`, "PATCH", actor, edit)).data.data.status, "Approved");
      assert.ok((await request(`/${draft.id}/download`, "POST", actor, {})).data.data.downloadedAt);
      const previousCalls = counters.image;
      assert.equal(previousCalls, live ? 3 : 4);
      assert.equal((await request(endpoint, "POST", actor, {})).data.data.imageState, "ready");
      if (!live) {
        const updatedEdit = { ...edit, sceneTexts: ["New hook", ...edit.sceneTexts.slice(1)] };
        assert.equal((await request(`/${draft.id}`, "PATCH", actor, updatedEdit)).status, 400);
        const edited = await request(`/${draft.id}`, "PATCH", actor, { ...updatedEdit, status: "Draft" });
        assert.equal(edited.data.data.imageState, "pending");
        assert.equal((await request(endpoint, "GET", actor)).status, 404);
        const rerendered = await request(endpoint, "POST", actor, {});
        assert.equal(rerendered.data.data.imageState, "ready", rerendered.data.data.imageError);
        assert.equal((await request(`/${draft.id}`, "PATCH", actor, updatedEdit)).data.data.status, "Approved");
      }
      assert.equal(counters.image, previousCalls);
      console.log("PROMO_REEL_OK", JSON.stringify({ role, live, imageRequests: counters.image, bytes: video.data.length,
        model: draft.model, duration: 15, size: "1080x1920", totalMs: Date.now() - start }));
      return;
    }
    assert.equal((await request("/admin/policy", "PUT", admin, { claims, spam, approval, format, daily: -1, globalDaily, regeneration, version })).status, 400);
    const limitedPolicy = await request("/admin/policy", "PUT", admin, { ...policyInput, daily: 5 });
    assert.equal(limitedPolicy.data.data.daily, 5);
    const configResult = await request(`/admin/config/${role}/Story`, "GET", admin);
    const { systemPrompt, userPrompt, allowReset, version: promptVersion } = configResult.data.data;
    assert.equal((await request(`/admin/config/${role}/Story`, "PUT", admin,
      { systemPrompt, userPrompt, allowEdit: false, allowReset, version: promptVersion })).status, 200);
    if (serviceMode) {
      const businessConfig = await request("/admin/config/Story", "GET", admin);
      assert.equal(businessConfig.data.data.allowEdit, true);
      assert.match(businessConfig.data.data.systemPrompt, /saved campaign/);
    }
    const logs = [];
    const generatedPrompts = new Map();
    for (const type of ["Advertisement", "Post", "Story"]) {
      const start = Date.now();
      const prompt = await request("/prompt", "POST", actor, { [sourceField]: id, type });
      assert.equal(prompt.status, 200, `${type} prompt: ${prompt.data.message}`);
      assert.ok(new Date(prompt.data.data.expiresAt).getTime() > Date.now());
      const draftInput = { [sourceField]: id, type, prompt: prompt.data.data.prompt, promptId: prompt.data.data.id,
        requestId: randomUUID() };
      generatedPrompts.set(type, draftInput);
      assert.equal((await request("", "POST", actor, { ...draftInput, prompt: "" })).status, 400);
      assert.equal((await request("", "POST", actor, { ...draftInput, requestId: "invalid" })).status, 400);
      assert.equal((await request(`/requests/${draftInput.requestId}`, "GET", actor)).data.data.state, "missing");
      if (type === "Story") {
        assert.equal(prompt.data.data.allowEdit, false);
        assert.equal((await request("", "POST", actor, { ...draftInput, prompt: "Unauthorized prompt edit" })).status, 403);
      }
      const created = await request("", "POST", actor, draftInput);
      assert.equal(created.status, 201, `${type} content: ${created.data.message}`);
      const draft = created.data.data;
      assert.equal(draft.type, type);
      assert.equal(draft.role, role);
      assert.equal(draft.sourceId, id);
      if (!serviceMode) await PromoContent.updateOne({ _id: draft.id }, { $unset: { role: "" } });
      const generation = await request(`/requests/${draftInput.requestId}`, "GET", actor);
      assert.equal(generation.data.data.state, "ready");
      assert.equal(generation.data.data.content.id, draft.id);
      assert.equal((await request(`/requests/${draftInput.requestId}`, "GET", outsider)).data.data.state, "missing");
      assert.equal((await request(`/${draft.id}`, "GET", actor)).data.data.id, draft.id);
      assert.equal((await request(`/${draft.id}`, "GET", outsider)).status, 404);
      assert.equal((await request(`/${draft.id}`, "GET", crossRole)).status, 404);
      const repeated = await request("", "POST", actor, draftInput);
      assert.equal(repeated.data.data.id, draft.id);
      assert.equal((await request("", "POST", actor, { ...draftInput, prompt: "Different request" })).status, 409);
      const edit = { headline: draft.headline, caption: draft.caption, hashtags: draft.hashtags, cta: draft.cta, status: "Approved" };
      assert.equal((await request(`/${draft.id}`, "PATCH", actor, edit)).status, 400);
      assert.equal((await request(`/${draft.id}/image`, "POST", outsider, {})).status, 404);
      assert.equal((await request(`/${draft.id}/image`, "POST", actor, { imagePrompt: "Untrusted override" })).status, 400);
      const imageStarted = Date.now();
      const generated = await request(`/${draft.id}/image`, "POST", actor, {});
      assert.equal(generated.status, 200, generated.data.message);
      assert.equal(generated.data.data.imageState, "ready", `${type}: ${generated.data.data.imageError}`);
      assert.ok(generated.data.data.imageWidth > 0);
      assert.ok(generated.data.data.imageHeight > 0);
      if (live) {
        assert.equal(generated.data.data.imageWidth, IMAGE_SIZES[type].width);
        assert.equal(generated.data.data.imageHeight, IMAGE_SIZES[type].height);
      }
      const imageDurationMs = Date.now() - imageStarted;
      const downloaded = await request(`/${draft.id}/image`, "GET", actor);
      assert.equal(downloaded.status, 200);
      assert.match(downloaded.mimeType, /^image\/(png|jpeg|webp)/);
      assert.ok(downloaded.data.length > 32);
      assert.equal((await request(`/${draft.id}/image`, "GET", outsider)).status, 404);
      assert.equal((await request(`/${draft.id}`, "PATCH", actor, { ...edit, headline: "x".repeat(101) })).status, 400);
      const saved = await request(`/${draft.id}`, "PATCH", actor, edit);
      assert.equal(saved.data.data.status, "Approved");
      assert.ok((await request(`/${draft.id}/download`, "POST", actor, {})).data.data.downloadedAt);
      // The same completed request must not spend another image allocation.
      const previousCalls = counters.image;
      assert.equal((await request(`/${draft.id}/image`, "POST", actor, {})).data.data.imageState, "ready");
      assert.equal(counters.image, previousCalls);
      logs.push({ role, type, model: draft.model, bytes: downloaded.data.length, mime: downloaded.mimeType,
        size: `${generated.data.data.imageWidth}x${generated.data.data.imageHeight}`,
        imageDurationMs, totalMs: Date.now() - start });
      console.log("PROMO_FORMAT_OK", JSON.stringify(logs.at(-1)));
    }
    assert.deepEqual(imageSizes, Object.values(IMAGE_SIZES).map(size => [size.width, size.height]));
    const history = await request("", "GET", actor);
    assert.equal(history.data.data.length, 3);
    assert.ok(history.data.data.every(entry => entry.status === "Approved" && entry.downloadedAt));
    assert.equal((await request("", "GET", outsider)).data.data.length, 0);
    const adminLogs = await request("/admin/logs", "GET", admin);
    assert.equal(adminLogs.data.data.filter(log => log.status === "Success").length, 3);
    assert.ok(adminLogs.data.data.every(log => log.role === role));
    assert.equal(counters.image, 3);
    if (!live) {
      const parent = history.data.data.find(record => record.type === "Post");
      const regenInput = { regenerateId: parent.id, requestId: randomUUID() };
      const regenerated = await request("", "POST", actor, regenInput);
      assert.equal(regenerated.status, 201);
      assert.equal(regenerated.data.data.version, 2);
      const regenId = regenerated.data.data.id;
      assert.equal((await request("", "POST", actor, regenInput)).data.data.id, regenId);
      simulateImageFailure = true;
      const failed = await request(`/${regenId}/image`, "POST", actor, {});
      assert.equal(failed.data.data.imageState, "failed");
      assert.match(failed.data.data.imageError, /valid Workers AI token/);
      assert.equal(failed.data.data.headline, regenerated.data.data.headline);
      assert.equal(failed.data.data.status, "Draft");
      simulateImageFailure = false;
      let started;
      let release;
      const startedPromise = new Promise(resolve => { started = resolve; });
      imageGate = { started, release: new Promise(resolve => { release = resolve; }) };
      const recovery = request(`/${regenId}/image`, "POST", actor, {});
      await Promise.race([startedPromise, recovery.then(() => { throw new Error("Image retry did not reach the provider."); })]);
      try {
        assert.equal((await request(`/${regenId}/image`, "POST", actor, {})).status, 409);
      } finally {
        release();
        imageGate = null;
      }
      const recovered = await recovery;
      assert.equal(recovered.data.data.imageState, "ready");
      const another = await request("", "POST", actor, { regenerateId: parent.id, requestId: randomUUID() });
      assert.equal(another.data.data.version, 3);
      const quota = await request(`/${another.data.data.id}/image`, "POST", actor, {});
      assert.equal(quota.data.data.imageState, "failed");
      assert.match(quota.data.data.imageError, /Daily generation limit reached/);
      assert.ok(quota.data.data.imageRetryAt);
      assert.equal(counters.image, 5);
      const blocked = await request(`/${another.data.data.id}/image`, "POST", actor, {});
      assert.equal(blocked.data.data.imageRetryAt, quota.data.data.imageRetryAt);
      assert.equal(counters.image, 5);
      const increased = await request("/admin/policy", "PUT", admin,
        { ...policyInput, version: limitedPolicy.data.data.version });
      assert.equal(increased.data.data.daily, 40);
      const retryable = await request(`/${another.data.data.id}`, "GET", actor);
      assert.equal(retryable.data.data.imageRetryAt, undefined);
      const resumed = await request(`/${another.data.data.id}/image`, "POST", actor, {});
      assert.equal(resumed.data.data.imageState, "ready");
      assert.equal(counters.image, 6);
      assert.equal((await request("", "POST", actor, { regenerateId: parent.id, requestId: randomUUID() })).status, 429);
      const expired = generatedPrompts.get("Advertisement");
      await PromoPrompt.updateOne({ _id: expired.promptId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const expiredResult = await request("", "POST", actor, { ...expired, requestId: randomUUID() });
      assert.equal(expiredResult.status, 409);
      assert.match(expiredResult.data.errors.promptId, /Generate a new prompt/);
      const beforeFailure = (await request("", "GET", actor)).data.data.length;
      simulateTextFailure = true;
      const textFailure = await request("", "POST", actor,
        { ...generatedPrompts.get("Post"), requestId: randomUUID() });
      assert.equal(textFailure.status, 502);
      assert.equal((await request("", "GET", actor)).data.data.length, beforeFailure);
      assert.ok((await request("/admin/logs", "GET", admin)).data.data.some(log => log.status === "Failed"));
      simulateTextFailure = false;
      simulateQwenOutage = true;
      const fallback = await request("/prompt", "POST", actor, promptBody);
      assert.equal(fallback.status, 200, fallback.data.message);
      assert.match(fallback.data.data.model, /^gemini-/);
      console.log("PROMO_ERROR_RECOVERY_OK", JSON.stringify({ retryRestored: true, quotaBlocked: true, duplicatePrevented: true }));
    }
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === databaseName) {
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
  }
});
