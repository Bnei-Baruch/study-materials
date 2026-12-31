package api

import (
	"log"
	"net/http"

	"github.com/Bnei-Baruch/study-material-service/integrations/kabbalahmedia"
	"github.com/Bnei-Baruch/study-material-service/storage"
	"github.com/gorilla/mux"
	"github.com/rs/cors"
	"github.com/spf13/viper"
)

// App represents the API application
type App struct {
	router              *mux.Router
	cors                *cors.Cors
	store               storage.PartStore
	eventStore          storage.EventStore
	eventTypeStore      storage.EventTypeStore
	templateStore       storage.TemplateStore
	kabbalahmediaClient *kabbalahmedia.Client
	templateConfig      *storage.TemplateConfig
	emailService        *EmailService
	apiSecretKey        string
	auth                *writeAuth
	bbLineupBaseURL     string
}

// NewApp creates a new App instance with dependencies
func NewApp(partStore storage.PartStore, eventStore storage.EventStore, eventTypeStore storage.EventTypeStore, templateStore storage.TemplateStore, kabbalahmediaClient *kabbalahmedia.Client, templateConfig *storage.TemplateConfig, apiSecretKey string, authConfig AuthConfig, bbLineupBaseURL string) *App {
	return &App{
		store:               partStore,
		eventStore:          eventStore,
		eventTypeStore:      eventTypeStore,
		templateStore:       templateStore,
		kabbalahmediaClient: kabbalahmediaClient,
		templateConfig:      templateConfig,
		emailService:        NewEmailService(),
		apiSecretKey:        apiSecretKey,
		auth:                newWriteAuth(authConfig),
		bbLineupBaseURL:     bbLineupBaseURL,
	}
}

// Init initializes and starts the API server
func (a *App) Init() {
	a.initCors()
	a.initRouters()

	handler := a.cors.Handler(a.writeAuthMiddleware(a.router))

	addr := viper.GetString("server.bind-address")
	log.Printf("Starting server on %s", addr)

	if err := http.ListenAndServe(addr, handler); err != nil {
		log.Fatal(err)
	}
}

// initCors initializes CORS settings
func (a *App) initCors() {
	a.cors = cors.New(cors.Options{
		AllowedOrigins:   []string{"*"},
		AllowedMethods:   []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodDelete, http.MethodOptions},
		AllowedHeaders:   []string{"*"},
		ExposedHeaders:   []string{"Content-Length", "Content-Type"},
		AllowCredentials: false,
		MaxAge:           300, // Cache preflight for 5 minutes
	})
}

// initRouters initializes API routes
func (a *App) initRouters() {
	a.router = mux.NewRouter()

	// Part endpoints
	a.router.HandleFunc("/api/parts", a.HandleCreatePart).Methods(http.MethodPost, http.MethodOptions)
	a.router.HandleFunc("/api/parts", a.HandleListParts).Methods(http.MethodGet, http.MethodOptions)
	a.router.HandleFunc("/api/parts/{id}", a.HandleGetPart).Methods(http.MethodGet, http.MethodOptions)
	a.router.HandleFunc("/api/parts/{id}", a.HandleUpdatePart).Methods(http.MethodPut, http.MethodOptions)
	a.router.HandleFunc("/api/parts/{id}", a.HandleDeletePart).Methods(http.MethodDelete, http.MethodOptions)
	a.router.HandleFunc("/api/parts/{id}/accept-pending/{field}", a.HandleAcceptPendingSync).Methods(http.MethodPost, http.MethodOptions)
	a.router.HandleFunc("/api/sources/search", a.HandleSearchSources).Methods(http.MethodGet, http.MethodOptions)
	a.router.HandleFunc("/api/sources/title", a.HandleGetSourceTitle).Methods(http.MethodGet, http.MethodOptions)

	// Event endpoints
	a.router.HandleFunc("/api/events", a.HandleCreateEvent).Methods(http.MethodPost, http.MethodOptions)
	a.router.HandleFunc("/api/events", a.HandleListEvents).Methods(http.MethodGet, http.MethodOptions)
	a.router.HandleFunc("/api/events/{id}", a.HandleGetEvent).Methods(http.MethodGet, http.MethodOptions)
	a.router.HandleFunc("/api/events/{id}", a.HandleUpdateEvent).Methods(http.MethodPut, http.MethodOptions)
	a.router.HandleFunc("/api/events/{id}", a.HandleDeleteEvent).Methods(http.MethodDelete, http.MethodOptions)
	a.router.HandleFunc("/api/events/{id}/duplicate", a.HandleDuplicateEvent).Methods(http.MethodPost, http.MethodOptions)
	a.router.HandleFunc("/api/events/{id}/toggle-public", a.HandleToggleEventPublic).Methods(http.MethodPut, http.MethodOptions)
	a.router.HandleFunc("/api/events/{id}/send-email", a.HandleSendEventEmail).Methods(http.MethodPost, http.MethodOptions)
	a.router.HandleFunc("/api/events/{event_id}/parts", a.HandleGetEventParts).Methods(http.MethodGet, http.MethodOptions)

	// Event type endpoints
	a.router.HandleFunc("/api/event-types", a.HandleListEventTypes).Methods(http.MethodGet, http.MethodOptions)
	a.router.HandleFunc("/api/event-types", a.HandleCreateEventType).Methods(http.MethodPost, http.MethodOptions)
	a.router.HandleFunc("/api/event-types/{id}", a.HandleGetEventType).Methods(http.MethodGet, http.MethodOptions)
	a.router.HandleFunc("/api/event-types/{id}", a.HandleUpdateEventType).Methods(http.MethodPut, http.MethodOptions)
	a.router.HandleFunc("/api/event-types/{id}", a.HandleDeleteEventType).Methods(http.MethodDelete, http.MethodOptions)

	// Template endpoints
	a.router.HandleFunc("/api/templates", a.HandleGetTemplates).Methods(http.MethodGet, http.MethodOptions)
	a.router.HandleFunc("/api/templates", a.HandleCreateTemplate).Methods(http.MethodPost, http.MethodOptions)
	a.router.HandleFunc("/api/templates/{id}", a.HandleUpdateTemplate).Methods(http.MethodPut, http.MethodOptions)
	a.router.HandleFunc("/api/templates/{id}", a.HandleDeleteTemplate).Methods(http.MethodDelete, http.MethodOptions)
	a.router.HandleFunc("/api/templates/sync", a.HandleSyncTemplates).Methods(http.MethodPost, http.MethodOptions)

	// Health check
	a.router.HandleFunc("/health", handleHealth).Methods(http.MethodGet, http.MethodOptions)
}

// handleHealth returns simple health check
func handleHealth(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(http.StatusOK)
	w.Write([]byte("OK"))
}
