"""Serve the React admin API and durable schedulers without active visitors."""
import logging


def main():
    from src.simlab_market_schedule import start
    logging.basicConfig(level=logging.INFO)
    start()
    from src.workflow_worker import start as start_workflow
    start_workflow()
    from src.admin_server import main as serve_admin
    serve_admin()


if __name__ == "__main__":
    main()
