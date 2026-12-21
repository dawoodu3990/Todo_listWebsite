# Daydial

Daydial is a full-stack task management web application designed to help users stay organized, manage their time, and avoid missing deadlines.

Users can create tasks, set deadlines, track countdowns, and receive personalized reminders through email and browser notifications. Daydial also integrates with Google Calendar to keep tasks and events organized in one place.


https://todo-listwebsite-6lx4.onrender.com

-- important note, Daydial is still a work in progress. I plan to purchase a domain and host it online so that anyone can access and use it as a standalone website. I also have many more features and improvements planned for the future!!!!!!!!!  many more thing to do still


## Why I Built Daydial

I wanted to create Daydial because, as someone who struggles to remember everything on busy days, I often find it difficult to keep track of tasks and deadlines. I wanted to build something that would help me stay organized while also solving a problem that many other people face. My goal was to create an application that makes everyday life a little easier by helping people manage their time, remember important tasks, and feel less overwhelmed by their busy schedules.

## Features

- Create, edit, complete, and delete tasks
- Set custom deadlines and countdown timers
- Receive email and browser notifications
- Customize reminder times and intervals
- Organize tasks into categories
- View tasks through a built-in calendar
- Connect and sync with Google Calendar
- Create and manage personal accounts
- Reset passwords and update profile information

## Technologies Used

| Technology | Purpose |
|------------|---------|
| HTML | Website structure |
| CSS | Styling and layout |
| JavaScript | Interactive functionality |
| Node.js | Backend development |
| PostgreSQL | Production database |
| Google Calendar API | Calendar integration |
| Web Push API | Browser notifications |
| SMTP | Email reminders |
| Docker | Application deployment |

## How It Works

1. Create an account and sign in.
2. Add a task and select a deadline.
3. Choose when you want to receive reminders.
4. Connect your Google Calendar if desired.
5. Receive notifications as your deadline approaches.
6. Mark your task as completed.

## Getting Started

### Prerequisites

- Node.js 22.9 or newer
- npm

### Installation

Clone the repository:

```bash
git clone https://github.com/dawoodu3990/Todo_listWebsite.git
```

Navigate to the project folder:

```bash
cd Todo_listWebsite
```

Install dependencies:

```bash
npm install
```

Start the application:

```bash
npm start
```

Open your browser and visit:

http://localhost:3000

### Running Tests

```bash
npm test
```

## Configuration

The application can run locally without external services. Email delivery and Google Calendar integration require additional configuration.

For production deployment, configure a PostgreSQL database, HTTPS, email credentials, and the required environment variables. The server must remain active for scheduled reminders to work reliably.

## Future Improvements

- Dark and light mode options
- Task prioritization
- Recurring tasks
- Productivity statistics
- Collaborative task management



## Author

GitHub: [@dawoodu3990](https://github.com/dawoodu3990)
