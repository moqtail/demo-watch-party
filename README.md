# Watch Party: Co-Viewing with Dual-Mode MOQ Transport

This project uses the MOQT protocol to enable **synchronized (time-aligned) watch parties** across distributed users, enabling both **video-on-demand (VoD) and live playback** with integrated video conferencing.

---
## Online Demo
Available at [https://watch-party.moqtail.dev](https://watch-party.moqtail.dev)

## Research Papers
* [Scaling The Cheer: Co-Viewing with Dual-Mode MOQ Transport](https://dl.acm.org/doi/10.1145/3793853.3798198)
* [MOQ-n-Roll: Live Sports Watch Parties](https://dl.acm.org/doi/10.1145/3789239.3793290)

## Run Locally
### Prerequisites

* **Docker**
* **Local Certificates**

### Running the Demo


```bash
# 1. Install the local CA.
mkcert -install

# 2. Generate certificate files for 'localhost', '127.0.0.1', and '::1'.
mkcert -key-file cert/key.pem -cert-file cert/cert.pem localhost 127.0.0.1 ::1

# 3.a. Run the Docker containers for development with hot-reloading
docker compose -f docker-compose.dev.yml up --build

# 3.b. Or run the Docker containers for production
docker compose up --build
```

**The app will be available at [http://localhost:15173](http://localhost:15173) by default.**

> [!NOTE]
> If you experience issues with TLS certificates, please check the [README](cert/README.md) in the `cert` directory for troubleshooting steps.
