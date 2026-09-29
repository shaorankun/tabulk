# TODO: đây là khung mẫu — chỉnh sửa khi backend/package.json đã tồn tại
# (sau khi scaffold project NestJS thật, `nest new .` hoặc tương đương)
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npx prisma generate
RUN npm run build
EXPOSE 3000
CMD ["node", "dist/main.js"]