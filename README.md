# Expense Tracker

Personal expense tracker featuring a Discord bot for quick entry, SQLite database backend, and a web dashboard interface.

## Features

- **Discord Bot Integration**: Easily log expenses directly via Discord commands.
- **Web Dashboard**: Modern interactive interface for tracking, categorizing, and viewing expenses.
- **SQLite Storage**: Persistent and lightweight local data storage.

## Getting Started

### Prerequisites

- Node.js (v16 or higher recommended)
- npm

### Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/nhiteshbohra/expense-tracker.git
   cd expense-tracker
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Environment Configuration:
   Create a `.env` file in the root directory with necessary environment variables:
   ```env
   PORT=3000
   DISCORD_TOKEN=your_discord_token_here
   # Add any additional environment configurations
   ```

### Running the Application

- **Start Web Dashboard / API Server**:
  ```bash
  npm start
  ```
- **Start Discord Bot**:
  ```bash
  npm run bot
  ```

## License

ISC
