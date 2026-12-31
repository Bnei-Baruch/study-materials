package api

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const teamToken = "babylon-test-token-0123456789abcdef"

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func signed(t *testing.T, key *rsa.PrivateKey, claims map[string]any) string {
	t.Helper()
	body, _ := json.Marshal(claims)
	msg := b64([]byte(`{"alg":"RS256","kid":"k1"}`)) + "." + b64(body)
	sum := sha256.Sum256([]byte(msg))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, sum[:])
	if err != nil {
		t.Fatal(err)
	}
	return msg + "." + b64(sig)
}

func TestWriteAuth(t *testing.T) {
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	certs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kty": "RSA", "kid": "k1", "alg": "RS256", "use": "sig",
			"n": b64(key.N.Bytes()), "e": b64(big.NewInt(int64(key.E)).Bytes()),
		}}})
	}))
	defer certs.Close()

	cfg := AuthConfig{KeycloakURL: certs.URL, KeycloakRealm: "main", KeycloakClientID: "study-materials-admin",
		TeamTokens: "babylon:" + teamToken + ",short:abc", Enforce: true}
	token := func(k *rsa.PrivateKey, change map[string]any) string {
		claims := map[string]any{"iss": certs.URL + "/realms/main", "exp": time.Now().Add(time.Hour).Unix(),
			"azp": "study-materials-admin", "typ": "Bearer", "preferred_username": "editor",
			"realm_access": map[string]any{"roles": []string{adminRole}}}
		for name, v := range change {
			claims[name] = v
		}
		return "Bearer " + signed(t, k, claims)
	}

	const proxy, outside = "10.77.1.213:5000", "203.0.113.9"
	viaProxy := map[string]string{"X-Real-IP": outside, "X-Forwarded-For": outside}
	ok := http.StatusOK
	no := http.StatusUnauthorized
	forbidden := http.StatusForbidden

	cases := []struct {
		name, method, path, peer string
		headers                  map[string]string
		auth, key                string
		want                     int
	}{
		{"read from outside", "GET", "/api/events", proxy, viaProxy, "", "", ok},
		{"anonymous through proxy", "DELETE", "/api/events/1", proxy, viaProxy, "", "", no},
		{"spoofed first forwarded hop", "PUT", "/api/parts/1", proxy, map[string]string{"X-Real-IP": outside, "X-Forwarded-For": "10.66.1.1, " + outside}, "", "", no},
		{"spoofed hop without real ip", "PUT", "/api/parts/1", proxy, map[string]string{"X-Forwarded-For": "10.66.1.1, " + outside}, "", "", no},
		{"outside peer claiming internal", "PUT", "/api/parts/1", outside + ":1", map[string]string{"X-Real-IP": "10.66.1.1"}, "", "", no},
		{"public 172 address", "PUT", "/api/parts/1", proxy, map[string]string{"X-Real-IP": "172.67.68.1"}, "", "", no},
		{"direct internal", "DELETE", "/api/events/1", "10.66.1.76:4000", nil, "", "", ok},
		{"internal through proxy", "POST", "/api/events", proxy, map[string]string{"X-Real-IP": "10.66.1.76"}, "", "", ok},
		{"api key", "DELETE", "/api/events/1", proxy, viaProxy, "", "secret", ok},
		{"wrong api key", "DELETE", "/api/events/1", proxy, viaProxy, "", "nope", no},
		{"team creates part", "POST", "/api/parts", proxy, viaProxy, "Bearer " + teamToken, "", ok},
		{"team updates part", "PUT", "/api/parts/abc", proxy, viaProxy, "Bearer " + teamToken, "", ok},
		{"team deletes part", "DELETE", "/api/parts/abc", proxy, viaProxy, "Bearer " + teamToken, "", forbidden},
		{"team sends email", "POST", "/api/events/1/send-email", proxy, viaProxy, "Bearer " + teamToken, "", forbidden},
		{"team edits event", "PUT", "/api/events/1", proxy, viaProxy, "Bearer " + teamToken, "", forbidden},
		{"short team token ignored", "POST", "/api/parts", proxy, viaProxy, "Bearer abc", "", no},
		{"admin login", "DELETE", "/api/events/1", proxy, viaProxy, token(key, nil), "", ok},
		{"expired login", "PUT", "/api/parts/1", proxy, viaProxy, token(key, map[string]any{"exp": time.Now().Add(-time.Hour).Unix()}), "", no},
		{"login without role", "PUT", "/api/parts/1", proxy, viaProxy, token(key, map[string]any{"realm_access": map[string]any{"roles": []string{}}}), "", no},
		{"login of another app", "PUT", "/api/parts/1", proxy, viaProxy, token(key, map[string]any{"azp": "events"}), "", no},
		{"id token", "PUT", "/api/parts/1", proxy, viaProxy, token(key, map[string]any{"typ": "ID"}), "", no},
		{"forged signature", "PUT", "/api/parts/1", proxy, viaProxy, token(other, nil), "", no},
	}

	run := func(cfg AuthConfig, method, path, peer string, headers map[string]string, auth, apiKey string) int {
		app := &App{apiSecretKey: "secret", auth: newWriteAuth(cfg)}
		h := app.writeAuthMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
		r := httptest.NewRequest(method, path, strings.NewReader(""))
		r.RemoteAddr = peer
		for k, v := range headers {
			r.Header.Set(k, v)
		}
		if auth != "" {
			r.Header.Set("Authorization", auth)
		}
		if apiKey != "" {
			r.Header.Set("X-API-Key", apiKey)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		return rec.Code
	}

	for _, c := range cases {
		if got := run(cfg, c.method, c.path, c.peer, c.headers, c.auth, c.key); got != c.want {
			t.Errorf("%s: got %d, want %d", c.name, got, c.want)
		}
	}

	cfg.Enforce = false
	if got := run(cfg, "DELETE", "/api/events/1", proxy, viaProxy, "", ""); got != ok {
		t.Errorf("log-only mode must let the request through, got %d", got)
	}
}
