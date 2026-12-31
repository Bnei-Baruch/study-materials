package api

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"log"
	"net"
	"net/http"
	"regexp"
	"strings"

	"github.com/coreos/go-oidc/v3/oidc"
)

// Who may write (GET and OPTIONS stay open to everyone):
//   - callers inside the network, as before
//   - the API secret key: everything
//   - a Keycloak login with the admin role (the admin pages): everything
//   - a team token: create and update lesson parts, nothing else

const adminRole = "study-materials_admin"

// AuthConfig configures write protection beyond the API secret key.
type AuthConfig struct {
	KeycloakURL      string // e.g. https://accounts.kab.info/auth
	KeycloakRealm    string
	KeycloakClientID string
	// TeamTokens is "name:token,name:token"
	TeamTokens string
	// Enforce rejects unauthorized writes. When false they are only logged, so
	// a rollout can be watched before anyone gets locked out.
	Enforce bool
}

type writeAuth struct {
	enforce  bool
	clientID string
	verifier *oidc.IDTokenVerifier
	teams    map[[sha256.Size]byte]string // token hash -> team name
}

// Internal networks. Writes from these need no credentials.
var internalNets = parseNets("127.0.0.0/8", "::1/128", "10.66.0.0/16", "10.77.0.0/16", "172.16.0.0/12")

func parseNets(cidrs ...string) []*net.IPNet {
	nets := make([]*net.IPNet, 0, len(cidrs))
	for _, c := range cidrs {
		_, n, err := net.ParseCIDR(c)
		if err != nil {
			panic(err)
		}
		nets = append(nets, n)
	}
	return nets
}

func isInternal(addr string) bool {
	ip := net.ParseIP(strings.TrimSpace(addr))
	if ip == nil {
		return false
	}
	for _, n := range internalNets {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

// clientIP is the address the request really came from. Forwarding headers
// count only when the direct peer is internal (our proxy). The proxy sets
// X-Real-IP, and appends to X-Forwarded-For, so earlier entries of the latter
// are whatever the caller chose to send.
func clientIP(r *http.Request) string {
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		peer = r.RemoteAddr
	}
	if !isInternal(peer) {
		return peer
	}
	if real := r.Header.Get("X-Real-IP"); real != "" {
		return strings.TrimSpace(real)
	}
	if values := r.Header.Values("X-Forwarded-For"); len(values) > 0 {
		hops := strings.Split(strings.Join(values, ","), ",")
		return strings.TrimSpace(hops[len(hops)-1])
	}
	return peer
}

func newWriteAuth(cfg AuthConfig) *writeAuth {
	auth := &writeAuth{
		enforce:  cfg.Enforce,
		clientID: cfg.KeycloakClientID,
		teams:    map[[sha256.Size]byte]string{},
	}

	if cfg.KeycloakURL != "" && cfg.KeycloakRealm != "" && cfg.KeycloakClientID != "" {
		issuer := strings.TrimRight(cfg.KeycloakURL, "/") + "/realms/" + cfg.KeycloakRealm
		// Keys are fetched on first use, so Keycloak being down doesn't block startup
		keys := oidc.NewRemoteKeySet(context.Background(), issuer+"/protocol/openid-connect/certs")
		// Access tokens name the client in "azp", not "aud"; it is checked below
		auth.verifier = oidc.NewVerifier(issuer, keys, &oidc.Config{SkipClientIDCheck: true})
	} else {
		log.Println("WARNING: Keycloak is not configured — logins from the admin pages are not accepted")
	}

	for _, entry := range strings.Split(cfg.TeamTokens, ",") {
		if strings.TrimSpace(entry) == "" {
			continue
		}
		name, token, ok := strings.Cut(strings.TrimSpace(entry), ":")
		if !ok || name == "" || len(token) < 32 {
			log.Printf("WARNING: ignoring team token %q: want name:token with a token of 32+ characters", name)
			continue
		}
		auth.teams[sha256.Sum256([]byte(token))] = name
		log.Printf("Team token loaded: %s", name)
	}

	return auth
}

func (w *writeAuth) isAdmin(ctx context.Context, raw string) (string, bool) {
	if w.verifier == nil {
		return "", false
	}
	token, err := w.verifier.Verify(ctx, raw)
	if err != nil {
		return "", false
	}
	var claims struct {
		AuthorizedParty string `json:"azp"`
		Type            string `json:"typ"`
		Username        string `json:"preferred_username"`
		RealmAccess     struct {
			Roles []string `json:"roles"`
		} `json:"realm_access"`
	}
	if err := token.Claims(&claims); err != nil {
		return "", false
	}
	if claims.AuthorizedParty != w.clientID || claims.Type != "Bearer" {
		return "", false
	}
	for _, role := range claims.RealmAccess.Roles {
		if role == adminRole {
			return claims.Username, true
		}
	}
	return "", false
}

var partPath = regexp.MustCompile(`^/api/parts/[^/]+$`)

func teamMayDo(method, path string) bool {
	return (method == http.MethodPost && path == "/api/parts") ||
		(method == http.MethodPut && partPath.MatchString(path))
}

// authorize names the caller, or returns the status to reject with.
func (a *App) authorize(r *http.Request) (who string, status int) {
	ip := clientIP(r)
	if isInternal(ip) {
		return "internal " + ip, 0
	}

	if key := r.Header.Get("X-API-Key"); key != "" && a.apiSecretKey != "" &&
		subtle.ConstantTimeCompare([]byte(key), []byte(a.apiSecretKey)) == 1 {
		return "api key " + ip, 0
	}

	raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || raw == "" {
		return "anonymous " + ip, http.StatusUnauthorized
	}

	if team, ok := a.auth.teams[sha256.Sum256([]byte(raw))]; ok {
		if !teamMayDo(r.Method, r.URL.Path) {
			return "team " + team + " " + ip, http.StatusForbidden
		}
		return "team " + team + " " + ip, 0
	}

	if user, ok := a.auth.isAdmin(r.Context(), raw); ok {
		return "user " + user + " " + ip, 0
	}
	return "bad token " + ip, http.StatusUnauthorized
}

// writeAuthMiddleware guards every request that changes something.
func (a *App) writeAuthMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet || r.Method == http.MethodHead || r.Method == http.MethodOptions {
			next.ServeHTTP(w, r)
			return
		}

		who, status := a.authorize(r)
		switch {
		case status == 0:
			log.Printf("[API] %s %s - %s", r.Method, r.URL.Path, who)
		case !a.auth.enforce:
			log.Printf("[API] %s %s - %s - WOULD BE REJECTED (%d), not enforced yet", r.Method, r.URL.Path, who, status)
		default:
			log.Printf("[API] %s %s - %s - rejected (%d)", r.Method, r.URL.Path, who, status)
			http.Error(w, http.StatusText(status), status)
			return
		}
		next.ServeHTTP(w, r)
	})
}
