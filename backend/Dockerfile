# TODO: this is a template — edit it once backend/package.json exists
# (after scaffolding the real NestJS project, `nest new .` or equivalent)
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npx prisma generate
RUN npm run build
EXPOSE 3000
CMD ["node", "dist/main.js"]